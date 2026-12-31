// OC Stream: motor. Usa a libobs para capturar câmera e som uma única vez e
// compor duas telas independentes (horizontal e vertical).
// Copyright (C) 2026 OChurch. Licença GPL-2.0-or-later (ver LICENSE).
//
// Conversa com a interface assim:
//   stdin   comandos, um JSON por linha   {"cmd":"corta","id":"cena1"}
//   stdout  avisos, um JSON por linha     {"ev":"nivel","pico":-12.5}
//   pipe    imagens de prévia             cabeçalho de 20 bytes + RGBA

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <algorithm>
#include <cstdarg>
#include <util/platform.h>
#include <obs.h>

using namespace std::chrono_literals;

static constexpr uint32_t H_L = 1920, H_A = 1080; // saída horizontal
static constexpr uint32_t V_L = 720, V_A = 1280;  // saída vertical
static constexpr uint32_t PREV_H_L = 640, PREV_H_A = 360;
static constexpr uint32_t PREV_V_L = 270, PREV_V_A = 480;
static const char *TESTE = "teste";

// ---------- avisos para a interface ----------

static std::mutex saidaMx;

class Json {
public:
	obs_data_t *d = obs_data_create();
	~Json() { obs_data_release(d); }
	Json &s(const char *k, const std::string &v) { obs_data_set_string(d, k, v.c_str()); return *this; }
	Json &n(const char *k, double v) { obs_data_set_double(d, k, v); return *this; }
	Json &i(const char *k, long long v) { obs_data_set_int(d, k, v); return *this; }
	Json &b(const char *k, bool v) { obs_data_set_bool(d, k, v); return *this; }
	void envia()
	{
		const char *t = obs_data_get_json(d);
		std::lock_guard<std::mutex> l(saidaMx);
		fprintf(stdout, "%s\n", t ? t : "{}");
		fflush(stdout);
	}
};

static void erro(const std::string &m) { Json().s("ev", "erro").s("msg", m).envia(); }

// ---------- registro (log) ----------

static FILE *logArq = nullptr;
static std::mutex logMx;

static void registra(int nivel, const char *fmt, va_list args, void *)
{
	if (!logArq || nivel > LOG_INFO)
		return;
	std::lock_guard<std::mutex> l(logMx);
	vfprintf(logArq, fmt, args);
	fputc('\n', logArq);
	fflush(logArq);
}

// ---------- imagens de prévia ----------

struct Quadro {
	std::vector<uint8_t> px;
	uint32_t l = 0, a = 0;
	bool novo = false;
};

// 0 = no ar na horizontal, 1 = no ar na vertical, 2 = prévia da próxima cena
static Quadro quadros[3];
static std::mutex quadroMx;
static std::condition_variable quadroCv;
static std::atomic<bool> rodando{true};

static void recebeQuadro(void *param, struct video_data *f)
{
	const size_t t = (size_t)param;
	const uint32_t l = t == 1 ? PREV_V_L : PREV_H_L, a = t == 1 ? PREV_V_A : PREV_H_A;
	{
		// Guarda só o mais novo: se a interface atrasar, o motor não espera.
		std::lock_guard<std::mutex> g(quadroMx);
		Quadro &q = quadros[t];
		q.l = l;
		q.a = a;
		q.px.resize((size_t)l * a * 4);
		for (uint32_t y = 0; y < a; y++)
			memcpy(q.px.data() + (size_t)y * l * 4, f->data[0] + (size_t)y * f->linesize[0], (size_t)l * 4);
		q.novo = true;
	}
	quadroCv.notify_one();
}

static bool escreve(HANDLE h, const void *p, size_t n)
{
	const uint8_t *b = (const uint8_t *)p;
	while (n) {
		DWORD w = 0;
		if (!WriteFile(h, b, (DWORD)n, &w, nullptr) || !w)
			return false;
		b += w;
		n -= w;
	}
	return true;
}

static void enviaQuadros(std::wstring caminho)
{
	HANDLE h = INVALID_HANDLE_VALUE;
	for (int i = 0; i < 50 && h == INVALID_HANDLE_VALUE && rodando; i++) {
		h = CreateFileW(caminho.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
		if (h == INVALID_HANDLE_VALUE)
			std::this_thread::sleep_for(100ms);
	}
	if (h == INVALID_HANDLE_VALUE) {
		erro("A prévia não conectou. Feche e abra o OC Stream.");
		return;
	}
	std::vector<uint8_t> px;
	while (rodando) {
		uint32_t cab[5] = {0x3143434F, 0, 0, 0, 0}; // "OCC1"
		{
			std::unique_lock<std::mutex> g(quadroMx);
			quadroCv.wait_for(g, 200ms, [] { return quadros[0].novo || quadros[1].novo || quadros[2].novo || !rodando; });
			static int vez = 0;
			int t = vez = (vez + 1) % 3;
			for (int i = 0; i < 2 && !quadros[t].novo; i++)
				t = (t + 1) % 3;
			Quadro &q = quadros[t];
			if (!q.novo)
				continue;
			std::swap(px, q.px);
			q.novo = false;
			cab[1] = (uint32_t)t;
			cab[2] = q.l;
			cab[3] = q.a;
			cab[4] = (uint32_t)px.size();
		}
		if (!escreve(h, cab, sizeof(cab)) || !escreve(h, px.data(), px.size()))
			break;
	}
	CloseHandle(h);
}

// ---------- som de teste ----------

struct Tom {
	obs_source_t *src;
	std::atomic<bool> vivo{true};
	std::thread th;
};

static const char *tomNome(void *) { return "Som de teste"; }

static void *tomCria(obs_data_t *, obs_source_t *src)
{
	Tom *t = new Tom;
	t->src = src;
	t->th = std::thread([t] {
		std::vector<float> buf(480);
		double fase = 0;
		uint64_t n = 0;
		const uint64_t ini = os_gettime_ns();
		while (t->vivo) {
			const double vol = 0.06 + 0.05 * std::sin((double)n / 48000.0 * 3.0);
			for (float &v : buf) {
				v = (float)(std::sin(fase) * vol);
				fase += 2 * 3.14159265358979 * 440 / 48000;
			}
			obs_source_audio a = {};
			a.data[0] = (const uint8_t *)buf.data();
			a.frames = (uint32_t)buf.size();
			a.speakers = SPEAKERS_MONO;
			a.format = AUDIO_FORMAT_FLOAT;
			a.samples_per_sec = 48000;
			a.timestamp = ini + n * 1000000000ULL / 48000;
			obs_source_output_audio(t->src, &a);
			n += buf.size();
			os_sleepto_ns(ini + n * 1000000000ULL / 48000);
		}
	});
	return t;
}

static void tomApaga(void *p)
{
	Tom *t = (Tom *)p;
	t->vivo = false;
	t->th.join();
	delete t;
}

static void registraTom()
{
	static obs_source_info i = {};
	i.id = "oc_som_teste";
	i.type = OBS_SOURCE_TYPE_INPUT;
	i.output_flags = OBS_SOURCE_AUDIO;
	i.get_name = tomNome;
	i.create = tomCria;
	i.destroy = tomApaga;
	obs_register_source(&i);
}

// ---------- saída de prévia do vertical ----------
// A libobs só entrega quadros de uma segunda tela a uma saída registrada.

static obs_output_t *previaV = nullptr;

static const char *saidaNome(void *) { return "Previa"; }
static void *saidaCria(obs_data_t *, obs_output_t *o) { return o; }
static void saidaApaga(void *) {}
static bool saidaLiga(void *o)
{
	obs_output_t *s = (obs_output_t *)o;
	return obs_output_can_begin_data_capture(s, 0) && obs_output_begin_data_capture(s, 0);
}
static void saidaPara(void *o, uint64_t) { obs_output_end_data_capture((obs_output_t *)o); }
static void saidaQuadro(void *, struct video_data *f) { recebeQuadro((void *)1, f); }

static void registraSaida()
{
	static obs_output_info i = {};
	i.id = "oc_previa";
	i.flags = OBS_OUTPUT_VIDEO;
	i.get_name = saidaNome;
	i.create = saidaCria;
	i.destroy = saidaApaga;
	i.start = saidaLiga;
	i.stop = saidaPara;
	i.raw_video = saidaQuadro;
	obs_register_output(&i);
}

// ---------- estúdio ----------

// As fontes (câmera, som, imagem...) são abertas uma vez só e entram em quantas
// cenas for preciso. Cada cena tem uma versão horizontal e uma vertical.

struct Fonte {
	std::string id, tipo, alvo, texto;
	obs_source_t *src = nullptr;
	obs_volmeter_t *medidor = nullptr;
	std::atomic<uint64_t> ultimo{0};
	uint32_t l = 0, a = 0;
	bool som() const { return tipo == "som"; }
};
struct Item {
	obs_sceneitem_t *h = nullptr, *v = nullptr;
	double x = 0, y = 0, l = 1, a = 1; // área na horizontal, de 0 a 1
};
struct Cena {
	obs_scene_t *h = nullptr, *v = nullptr;
	std::map<std::string, Item> itens;
};

static obs_canvas_t *telaV = nullptr;
static obs_source_t *trocaH = nullptr, *trocaV = nullptr; // o que está no ar
static std::map<std::string, std::unique_ptr<Fonte>> fontes;
static std::map<std::string, Cena> cenas;
static std::string noAr, naPrevia;
static double recorte = 0.5; // 0 = encostado na esquerda, 1 = na direita
static std::string imagemTeste;

static void nivel(void *param, const float *, const float *pico, const float *entrada)
{
	Fonte *f = (Fonte *)param;
	const uint64_t agora = os_gettime_ns();
	if (agora - f->ultimo < 50000000ULL)
		return;
	f->ultimo = agora;
	float p = -INFINITY, e = -INFINITY;
	for (int i = 0; i < 2; i++) {
		p = std::max(p, pico[i]);
		e = std::max(e, entrada[i]);
	}
	Json().s("ev", "nivel").s("id", f->id).n("pico", std::isfinite(p) ? p : -100).n("entrada", std::isfinite(e) ? e : -100).envia();
}

static void enquadra(const Fonte &f, Item &i)
{
	if (f.som())
		return;
	obs_transform_info t = {};
	t.scale = {1.0f, 1.0f};
	t.alignment = OBS_ALIGN_LEFT | OBS_ALIGN_TOP;
	t.bounds_alignment = OBS_ALIGN_CENTER;
	t.bounds_type = OBS_BOUNDS_SCALE_INNER;
	const bool cheia = i.l > 0.99 && i.a > 0.99;
	if (i.h) {
		vec2_set(&t.pos, (float)(i.x * H_L), (float)(i.y * H_A));
		vec2_set(&t.bounds, (float)(i.l * H_L), (float)(i.a * H_A));
		obs_sceneitem_set_info2(i.h, &t);
	}
	if (!i.v)
		return;
	if (f.tipo == "camera" && cheia) {
		// Mesma câmera, na altura toda do vertical; só o deslocamento muda.
		const double prop = f.l && f.a ? (double)f.l / f.a : 16.0 / 9.0;
		const double larg = std::max(prop * V_A, (double)V_L);
		t.bounds_type = OBS_BOUNDS_SCALE_OUTER;
		vec2_set(&t.bounds, (float)larg, (float)V_A);
		vec2_set(&t.pos, (float)(-(larg - V_L) * recorte), 0.0f);
	} else {
		// No vertical, o resto usa quase toda a largura, na mesma altura da tela.
		const double m = cheia ? 0 : 0.05;
		vec2_set(&t.pos, (float)(m * V_L), (float)(i.y * V_A));
		vec2_set(&t.bounds, (float)((1 - 2 * m) * V_L), (float)(i.a * V_A));
	}
	obs_sceneitem_set_info2(i.v, &t);
}

static void enquadraTudo()
{
	for (auto &c : cenas)
		for (auto &i : c.second.itens) {
			auto f = fontes.find(i.first);
			if (f != fontes.end())
				enquadra(*f->second, i.second);
		}
}

static obs_data_t *ajustes(const Fonte &f)
{
	obs_data_t *s = obs_data_create();
	if (f.tipo == "camera") {
		obs_data_set_string(s, f.alvo == TESTE ? "file" : "video_device_id", f.alvo == TESTE ? imagemTeste.c_str() : f.alvo.c_str());
	} else if (f.tipo == "som") {
		obs_data_set_string(s, "device_id", f.alvo.c_str());
	} else if (f.tipo == "tela") {
		obs_data_set_string(s, "monitor_id", f.alvo.c_str());
	} else if (f.tipo == "imagem") {
		obs_data_set_string(s, "file", f.alvo.c_str());
	} else if (f.tipo == "texto") {
		obs_data_t *letra = obs_data_create();
		obs_data_set_string(letra, "face", "Segoe UI");
		obs_data_set_string(letra, "style", "Bold");
		obs_data_set_int(letra, "size", 160);
		obs_data_set_int(letra, "flags", OBS_FONT_BOLD);
		obs_data_set_obj(s, "font", letra);
		obs_data_release(letra);
		obs_data_set_string(s, "text", f.texto.c_str());
		obs_data_set_int(s, "color", 0xFFFFFF);
	}
	return s;
}

static const char *tipoObs(const Fonte &f)
{
	if (f.tipo == "camera") return f.alvo == TESTE ? "image_source" : "dshow_input";
	if (f.tipo == "som") return f.alvo == TESTE ? "oc_som_teste" : "wasapi_input_capture";
	if (f.tipo == "tela") return "monitor_capture";
	if (f.tipo == "imagem") return "image_source";
	if (f.tipo == "texto") return "text_gdiplus_v3";
	return "";
}

static void fecha(Fonte &f)
{
	for (auto &c : cenas) {
		auto i = c.second.itens.find(f.id);
		if (i == c.second.itens.end())
			continue;
		if (i->second.h) obs_sceneitem_remove(i->second.h);
		if (i->second.v) obs_sceneitem_remove(i->second.v);
		c.second.itens.erase(i);
	}
	if (f.medidor) {
		obs_volmeter_remove_callback(f.medidor, nivel, &f);
		obs_volmeter_destroy(f.medidor);
		f.medidor = nullptr;
	}
	if (f.src) obs_source_release(f.src);
	f.src = nullptr;
	f.l = f.a = 0;
}

static void abre(Fonte &f, const char *nome)
{
	if (f.alvo.empty() && f.tipo != "texto")
		return; // ainda sem aparelho escolhido
	obs_data_t *s = ajustes(f);
	f.src = obs_source_create(tipoObs(f), f.id.c_str(), s, nullptr);
	obs_data_release(s);
	if (!f.src) {
		erro(std::string("Não consegui abrir a fonte ") + nome + ".");
		return;
	}
	if (f.som()) {
		f.medidor = obs_volmeter_create(OBS_FADER_LOG);
		obs_volmeter_add_callback(f.medidor, nivel, &f);
		obs_volmeter_attach_source(f.medidor, f.src);
	} else {
		// O som do culto vem da mesa, não do microfone da câmera.
		obs_source_set_audio_mixers(f.src, 0);
	}
}

template<class F> static void cada(obs_data_t *d, const char *k, F faz)
{
	obs_data_array_t *v = obs_data_get_array(d, k);
	const size_t n = v ? obs_data_array_count(v) : 0;
	for (size_t i = 0; i < n; i++) {
		obs_data_t *o = obs_data_array_item(v, i);
		faz(o);
		obs_data_release(o);
	}
	if (v) obs_data_array_release(v);
}

static void poeNoAr(const std::string &id, bool suave)
{
	auto c = cenas.find(id);
	obs_source_t *h = c == cenas.end() ? nullptr : obs_scene_get_source(c->second.h);
	obs_source_t *v = c == cenas.end() ? nullptr : obs_scene_get_source(c->second.v);
	if (suave && h && !noAr.empty()) {
		obs_transition_start(trocaH, OBS_TRANSITION_MODE_AUTO, 400, h);
		obs_transition_start(trocaV, OBS_TRANSITION_MODE_AUTO, 400, v);
	} else {
		obs_transition_set(trocaH, h);
		obs_transition_set(trocaV, v);
	}
	noAr = c == cenas.end() ? "" : id;
}

// ---------- prévia da próxima cena ----------

static std::mutex previaMx;
static obs_source_t *previaSrc = nullptr;
static gs_texrender_t *previaTex = nullptr;
static gs_stagesurf_t *previaCopia[2] = {};

static void poeNaPrevia(const std::string &id)
{
	auto c = cenas.find(id);
	obs_source_t *nova = c == cenas.end() ? nullptr : obs_source_get_ref(obs_scene_get_source(c->second.h));
	naPrevia = nova ? id : "";
	if (nova) obs_source_inc_showing(nova);
	obs_source_t *velha;
	{
		std::lock_guard<std::mutex> g(previaMx);
		velha = previaSrc;
		previaSrc = nova;
	}
	if (velha) {
		obs_source_dec_showing(velha);
		obs_source_release(velha);
	}
}

static void desenhaPrevia(void *)
{
	static uint32_t n = 0;
	static bool tem[2] = {};
	static uint64_t antes = 0;
	const uint64_t agora = os_gettime_ns();
	if (agora - antes < 60000000ULL)
		return; // 15 quadros por segundo bastam para escolher a cena
	antes = agora;
	n++;
	obs_source_t *src = nullptr;
	{
		std::lock_guard<std::mutex> g(previaMx);
		if (previaSrc) src = obs_source_get_ref(previaSrc);
	}
	const int i = n & 1;
	if (!previaTex) {
		previaTex = gs_texrender_create(GS_RGBA, GS_ZS_NONE);
		for (auto &c : previaCopia)
			c = gs_stagesurface_create(PREV_H_L, PREV_H_A, GS_RGBA);
	}
	gs_texrender_reset(previaTex);
	if (gs_texrender_begin(previaTex, PREV_H_L, PREV_H_A)) {
		vec4 preto;
		vec4_set(&preto, 0.0f, 0.0f, 0.0f, 1.0f);
		gs_clear(GS_CLEAR_COLOR, &preto, 0.0f, 0);
		gs_ortho(0.0f, (float)H_L, 0.0f, (float)H_A, -100.0f, 100.0f);
		if (src) {
			gs_blend_state_push();
			gs_reset_blend_state();
			obs_source_video_render(src);
			gs_blend_state_pop();
		}
		gs_texrender_end(previaTex);
		gs_stage_texture(previaCopia[i], gs_texrender_get_texture(previaTex));
		tem[i] = true;
	}
	// Lê a cópia anterior, que a placa já terminou.
	uint8_t *px;
	uint32_t passo;
	if (tem[i ^ 1] && gs_stagesurface_map(previaCopia[i ^ 1], &px, &passo)) {
		video_data f = {};
		f.data[0] = px;
		f.linesize[0] = passo;
		recebeQuadro((void *)2, &f);
		gs_stagesurface_unmap(previaCopia[i ^ 1]);
	}
	if (src) obs_source_release(src);
}

// ---------- cenas ----------

static void soltaCena(Cena &c)
{
	for (auto &i : c.itens) {
		if (i.second.h) obs_sceneitem_remove(i.second.h);
		if (i.second.v) obs_sceneitem_remove(i.second.v);
	}
	c.itens.clear();
	if (c.h) { obs_source_remove(obs_scene_get_source(c.h)); obs_scene_release(c.h); }
	if (c.v) { obs_source_remove(obs_scene_get_source(c.v)); obs_scene_release(c.v); }
	c.h = c.v = nullptr;
}

// Recebe a lista inteira e mexe só no que mudou, para não piscar o que está no ar.
static void arruma(obs_data_t *e)
{
	recorte = std::clamp(obs_data_get_double(e, "recorte"), 0.0, 1.0);
	std::map<std::string, bool> ficaF, ficaC;

	cada(e, "fontes", [&](obs_data_t *o) { ficaF[obs_data_get_string(o, "id")] = true; });
	for (auto f = fontes.begin(); f != fontes.end();) {
		if (ficaF.count(f->first)) { ++f; continue; }
		fecha(*f->second);
		f = fontes.erase(f);
	}
	cada(e, "fontes", [&](obs_data_t *o) {
		const std::string id = obs_data_get_string(o, "id"), tipo = obs_data_get_string(o, "tipo");
		const std::string alvo = obs_data_get_string(o, "alvo"), texto = obs_data_get_string(o, "texto");
		auto &p = fontes[id];
		if (!p) p = std::make_unique<Fonte>();
		Fonte &f = *p;
		if (f.id.empty() || f.tipo != tipo || f.alvo != alvo) {
			fecha(f);
			obs_wait_for_destroy_queue(); // solta a placa antes de abrir de novo
			f.id = id; f.tipo = tipo; f.alvo = alvo; f.texto = texto;
			abre(f, obs_data_get_string(o, "nome"));
		} else if (f.texto != texto) {
			f.texto = texto;
			obs_data_t *s = ajustes(f);
			if (f.src) obs_source_update(f.src, s);
			obs_data_release(s);
		}
		if (f.som() && f.src) {
			// A barra vai de -60 a 0 dB, a mesma escala do medidor.
			const double v = std::clamp(obs_data_get_double(o, "volume"), 0.0, 1.0);
			obs_source_set_volume(f.src, v <= 0 ? 0.0f : (float)std::pow(10.0, (v - 1) * 60 / 20));
			obs_source_set_muted(f.src, obs_data_get_bool(o, "mudo"));
		}
	});

	cada(e, "cenas", [&](obs_data_t *o) {
		const std::string id = obs_data_get_string(o, "id");
		ficaC[id] = true;
		Cena &c = cenas[id];
		if (!c.h) {
			c.h = obs_scene_create(id.c_str());
			c.v = obs_canvas_scene_create(telaV, id.c_str());
		}
		std::vector<obs_sceneitem_t *> h, v; // de baixo para cima
		std::map<std::string, bool> fica;
		cada(o, "itens", [&](obs_data_t *t) {
			const std::string fid = obs_data_get_string(t, "f");
			auto f = fontes.find(fid);
			if (f == fontes.end() || !f->second->src || fica.count(fid))
				return;
			fica[fid] = true;
			Item &i = c.itens[fid];
			if (!i.h) i.h = obs_scene_add(c.h, f->second->src);
			if (!i.v && !f->second->som()) i.v = obs_scene_add(c.v, f->second->src);
			i.x = obs_data_get_double(t, "x");
			i.y = obs_data_get_double(t, "y");
			i.l = std::clamp(obs_data_get_double(t, "l"), 0.02, 4.0);
			i.a = std::clamp(obs_data_get_double(t, "a"), 0.02, 4.0);
			const bool ve = !obs_data_get_bool(t, "oculta");
			if (i.h) { obs_sceneitem_set_visible(i.h, ve); h.push_back(i.h); }
			if (i.v) { obs_sceneitem_set_visible(i.v, ve); v.push_back(i.v); }
		});
		for (auto i = c.itens.begin(); i != c.itens.end();) {
			if (fica.count(i->first)) { ++i; continue; }
			if (i->second.h) obs_sceneitem_remove(i->second.h);
			if (i->second.v) obs_sceneitem_remove(i->second.v);
			i = c.itens.erase(i);
		}
		if (h.size() > 1) obs_scene_reorder_items(c.h, h.data(), h.size());
		if (v.size() > 1) obs_scene_reorder_items(c.v, v.data(), v.size());
	});

	const std::string ar = obs_data_get_string(e, "ar"), previa = obs_data_get_string(e, "previa");
	if (ar != noAr) poeNoAr(ar, obs_data_get_bool(e, "suave"));
	if (previa != naPrevia) poeNaPrevia(previa);
	for (auto c = cenas.begin(); c != cenas.end();) {
		if (ficaC.count(c->first)) { ++c; continue; }
		soltaCena(c->second);
		c = cenas.erase(c);
	}
	enquadraTudo();
}

static obs_data_array_t *lista(const char *tipo, const char *prop)
{
	obs_data_array_t *r = obs_data_array_create();
	obs_properties_t *ps = obs_get_source_properties(tipo);
	obs_property_t *p = ps ? obs_properties_get(ps, prop) : nullptr;
	const size_t n = p ? obs_property_list_item_count(p) : 0;
	for (size_t i = 0; i < n; i++) {
		const char *id = obs_property_list_item_string(p, i);
		const char *nome = obs_property_list_item_name(p, i);
		if (!id || !*id || !strcmp(id, "DUMMY"))
			continue;
		obs_data_t *o = obs_data_create();
		obs_data_set_string(o, "id", id);
		obs_data_set_string(o, "nome", nome ? nome : id);
		obs_data_array_push_back(r, o);
		obs_data_release(o);
	}
	if (ps) obs_properties_destroy(ps);
	return r;
}

static void listaAparelhos()
{
	Json j;
	j.s("ev", "aparelhos");
	obs_data_array_t *c = lista("dshow_input", "video_device_id");
	obs_data_array_t *a = lista("wasapi_input_capture", "device_id");
	obs_data_array_t *t = lista("monitor_capture", "monitor_id");
	obs_data_set_array(j.d, "telas", t);
	obs_data_array_release(t);
	obs_data_set_array(j.d, "cameras", c);
	obs_data_set_array(j.d, "sons", a);
	obs_data_array_release(c);
	obs_data_array_release(a);
	j.envia();
}

static bool carrega(const char *nome)
{
	const std::string bin = std::string("../../core/") + nome + "/" + nome + ".dll";
	const std::string dados = std::string("../../core/") + nome + "/data";
	obs_module_t *m = nullptr;
	const int r = obs_open_module(&m, bin.c_str(), dados.c_str());
	if (r != MODULE_SUCCESS || !obs_init_module(m)) {
		erro(std::string("Uma parte do motor não carregou: ") + nome);
		return false;
	}
	return true;
}

static std::string utf8(const wchar_t *w)
{
	const int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
	std::string s(n > 0 ? n - 1 : 0, '\0');
	if (n > 1)
		WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
	return s;
}

static bool liga(const std::string &pastaCfg)
{
	if (!obs_startup("pt-BR", pastaCfg.c_str(), nullptr)) {
		erro("O motor não iniciou.");
		return false;
	}
	obs_video_info v = {};
	v.graphics_module = "libobs-d3d11";
	v.fps_num = 30;
	v.fps_den = 1;
	v.base_width = v.output_width = H_L;
	v.base_height = v.output_height = H_A;
	v.output_format = VIDEO_FORMAT_NV12;
	v.colorspace = VIDEO_CS_709;
	v.range = VIDEO_RANGE_PARTIAL;
	v.gpu_conversion = true;
	v.scale_type = OBS_SCALE_BICUBIC;
	const int r = obs_reset_video(&v);
	if (r != OBS_VIDEO_SUCCESS) {
		erro("A placa de vídeo não iniciou (código " + std::to_string(r) + "). Atualize o driver dela.");
		return false;
	}
	obs_audio_info a = {48000, SPEAKERS_STEREO};
	if (!obs_reset_audio(&a)) {
		erro("O som não iniciou.");
		return false;
	}
	if (!carrega("image-source") || !carrega("win-dshow") || !carrega("win-wasapi") || !carrega("obs-transitions"))
		return false;
	carrega("win-capture"); // sem estas duas dá para seguir com câmera e som
	carrega("obs-text");
	obs_post_load_modules();
	registraTom();
	registraSaida();

	v.base_width = v.output_width = V_L;
	v.base_height = v.output_height = V_A;
	telaV = obs_canvas_create("Vertical", &v, ACTIVATE | SCENE_REF);
	if (!telaV || !obs_canvas_has_video(telaV)) {
		erro("A tela vertical não iniciou.");
		return false;
	}
	trocaH = obs_source_create_private("fade_transition", "Horizontal", nullptr);
	trocaV = obs_source_create_private("fade_transition", "Vertical", nullptr);
	if (!trocaH || !trocaV) {
		erro("A troca de cenas não iniciou.");
		return false;
	}
	obs_transition_set_size(trocaH, H_L, H_A);
	obs_transition_set_size(trocaV, V_L, V_A);
	obs_set_output_source(0, trocaH);
	obs_canvas_set_channel(telaV, 0, trocaV);
	obs_add_main_rendered_callback(desenhaPrevia, nullptr);

	video_scale_info c = {VIDEO_FORMAT_RGBA, PREV_H_L, PREV_H_A, VIDEO_RANGE_FULL, VIDEO_CS_SRGB};
	obs_add_raw_video_callback(&c, recebeQuadro, (void *)0);
	c.width = PREV_V_L;
	c.height = PREV_V_A;
	previaV = obs_output_create("oc_previa", "Previa vertical", nullptr, nullptr);
	if (previaV) {
		obs_output_set_media(previaV, obs_canvas_get_video(telaV), obs_get_audio());
		obs_output_set_video_conversion(previaV, &c);
	}
	if (!previaV || !obs_output_start(previaV)) {
		erro("A prévia vertical não iniciou.");
		return false;
	}
	return true;
}

static void desliga()
{
	if (previaV) {
		obs_output_force_stop(previaV);
		obs_output_release(previaV);
	}
	obs_remove_raw_video_callback(recebeQuadro, (void *)0);
	obs_remove_main_rendered_callback(desenhaPrevia, nullptr);
	poeNaPrevia("");
	if (trocaH && trocaV) poeNoAr("", false);
	for (auto &f : fontes)
		fecha(*f.second);
	for (auto &c : cenas)
		soltaCena(c.second);
	cenas.clear();
	fontes.clear();
	obs_set_output_source(0, nullptr);
	if (telaV) obs_canvas_set_channel(telaV, 0, nullptr);
	if (trocaH) obs_source_release(trocaH);
	if (trocaV) obs_source_release(trocaV);
	if (previaTex) {
		obs_enter_graphics();
		gs_texrender_destroy(previaTex);
		for (auto c : previaCopia)
			gs_stagesurface_destroy(c);
		obs_leave_graphics();
	}
	if (telaV) {
		obs_canvas_remove(telaV);
		obs_canvas_release(telaV);
	}
	obs_wait_for_destroy_queue();
	obs_shutdown();
}

static std::mutex estudioMx;

static void vigia()
{
	os_cpu_usage_info_t *cpu = os_cpu_usage_info_start();
	while (rodando) {
		for (int i = 0; i < 10 && rodando; i++)
			std::this_thread::sleep_for(100ms);
		if (!rodando) break;
		std::lock_guard<std::mutex> g(estudioMx);
		bool mudou = false;
		obs_data_t *tam = obs_data_create();
		for (auto &p : fontes) {
			Fonte &f = *p.second;
			if (f.som() || !f.src)
				continue;
			const uint32_t l = obs_source_get_width(f.src), a = obs_source_get_height(f.src);
			mudou |= l != f.l || a != f.a;
			f.l = l;
			f.a = a;
			obs_data_set_int(tam, f.id.c_str(), l && a ? (long long)l * 10000 + a : 0);
		}
		if (mudou) enquadraTudo(); // a câmera só informa o tamanho depois de abrir
		Json j;
		j.s("ev", "estado").n("fps", obs_get_active_fps()).n("cpu", os_cpu_usage_info_query(cpu)).i("perdidos", obs_get_lagged_frames());
		obs_data_set_obj(j.d, "tamanhos", tam);
		obs_data_release(tam);
		j.envia();
	}
	os_cpu_usage_info_destroy(cpu);
}

static void comando(obs_data_t *c)
{
	const std::string n = obs_data_get_string(c, "cmd");
	std::lock_guard<std::mutex> g(estudioMx);
	if (n == "listar") listaAparelhos();
	else if (n == "estudio") arruma(c);
	else if (n == "recorte") { recorte = std::clamp(obs_data_get_double(c, "x"), 0.0, 1.0); enquadraTudo(); }
}

// motor.exe <pipe> <pasta de configuração> <arquivo de log> <imagem de teste>
int wmain(int argc, wchar_t **argv)
{
	SetConsoleOutputCP(CP_UTF8);
	if (argc < 5) {
		fprintf(stderr, "Este programa e aberto pelo OC Stream.\n");
		return 2;
	}
	// A libobs procura os dados dela a partir da pasta do executável.
	wchar_t eu[MAX_PATH * 4];
	GetModuleFileNameW(nullptr, eu, MAX_PATH * 4);
	std::wstring pasta(eu);
	pasta.resize(pasta.find_last_of(L"\\/"));
	SetCurrentDirectoryW(pasta.c_str());

	logArq = _wfopen(argv[3], L"w");
	base_set_log_handler(registra, nullptr);
	imagemTeste = utf8(argv[4]);

	int saida = 1;
	std::thread previa, olho;
	if (liga(utf8(argv[2]))) {
		saida = 0;
		previa = std::thread(enviaQuadros, std::wstring(argv[1]));
		olho = std::thread(vigia);
		Json().s("ev", "pronto").s("obs", obs_get_version_string()).envia();
		listaAparelhos();
		std::string linha;
		while (std::getline(std::cin, linha)) { // acaba também se a interface fechar
			obs_data_t *c = obs_data_create_from_json(linha.c_str());
			if (!c) continue;
			const bool sair = !strcmp(obs_data_get_string(c, "cmd"), "sair");
			if (!sair) comando(c);
			obs_data_release(c);
			if (sair) break;
		}
	}
	rodando = false;
	quadroCv.notify_all();
	if (olho.joinable()) olho.join();
	if (previa.joinable()) {
		CancelSynchronousIo((HANDLE)previa.native_handle());
		previa.join();
	}
	desliga();
	const long vazou = bnum_allocs();
	blog(LOG_INFO, "Motor encerrado. Memoria pendente: %ld", vazou);
	return saida;
}
