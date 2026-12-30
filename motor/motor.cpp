// OC Stream: motor. Usa a libobs para capturar câmera e som uma única vez e
// compor duas telas independentes (horizontal e vertical).
// Copyright (C) 2026 OChurch. Licença GPL-2.0-or-later (ver LICENSE).
//
// Conversa com a interface assim:
//   stdin   comandos, um JSON por linha   {"cmd":"camera","id":"..."}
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

static Quadro quadros[2];
static std::mutex quadroMx;
static std::condition_variable quadroCv;
static std::atomic<bool> rodando{true};

static void recebeQuadro(void *param, struct video_data *f)
{
	const size_t t = (size_t)param;
	const uint32_t l = t ? PREV_V_L : PREV_H_L, a = t ? PREV_V_A : PREV_H_A;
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
			quadroCv.wait_for(g, 200ms, [] { return quadros[0].novo || quadros[1].novo || !rodando; });
			static int vez = 0;
			vez ^= 1;
			const int t = quadros[vez].novo ? vez : vez ^ 1;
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

static obs_canvas_t *telaV = nullptr;
static obs_scene_t *cenaH = nullptr, *cenaV = nullptr;
static obs_source_t *camera = nullptr, *som = nullptr;
static obs_sceneitem_t *itemH = nullptr, *itemV = nullptr;
static obs_volmeter_t *medidor = nullptr;
static double recorte = 0.5; // 0 = encostado na esquerda, 1 = na direita
static double volume = 1.0;
static bool mudo = false;
static std::string imagemTeste, cameraId, somId;

static void enquadra()
{
	obs_transform_info t = {};
	t.scale = {1.0f, 1.0f};
	t.alignment = OBS_ALIGN_LEFT | OBS_ALIGN_TOP;
	t.bounds_alignment = OBS_ALIGN_CENTER;
	if (itemH) {
		t.bounds_type = OBS_BOUNDS_SCALE_INNER;
		vec2_set(&t.bounds, (float)H_L, (float)H_A);
		vec2_zero(&t.pos);
		obs_sceneitem_set_info2(itemH, &t);
	}
	if (itemV) {
		// Mesma câmera, na altura toda do vertical; só o deslocamento muda.
		uint32_t l = obs_source_get_width(camera), a = obs_source_get_height(camera);
		const double prop = l && a ? (double)l / a : 16.0 / 9.0;
		const double larg = std::max(prop * V_A, (double)V_L);
		t.bounds_type = OBS_BOUNDS_SCALE_OUTER;
		vec2_set(&t.bounds, (float)larg, (float)V_A);
		vec2_set(&t.pos, (float)(-(larg - V_L) * recorte), 0.0f);
		obs_sceneitem_set_info2(itemV, &t);
	}
}

static void trocaCamera(const std::string &id)
{
	if (itemH) obs_sceneitem_remove(itemH);
	if (itemV) obs_sceneitem_remove(itemV);
	itemH = itemV = nullptr;
	if (camera) obs_source_release(camera);
	camera = nullptr;
	obs_wait_for_destroy_queue(); // solta a placa antes de abrir de novo
	cameraId = id;
	if (id.empty())
		return;

	obs_data_t *s = obs_data_create();
	if (id == TESTE) {
		obs_data_set_string(s, "file", imagemTeste.c_str());
		camera = obs_source_create("image_source", "Imagem de teste", s, nullptr);
	} else {
		obs_data_set_string(s, "video_device_id", id.c_str());
		camera = obs_source_create("dshow_input", "Câmera", s, nullptr);
	}
	obs_data_release(s);
	if (!camera) {
		erro("Não consegui abrir essa câmera.");
		return;
	}
	// O som do culto vem da mesa, não do microfone da câmera.
	obs_source_set_audio_mixers(camera, 0);
	itemH = obs_scene_add(cenaH, camera);
	itemV = obs_scene_add(cenaV, camera);
	enquadra();
}

static void aplicaVolume()
{
	if (!som) return;
	obs_source_set_volume(som, (float)volume);
	obs_source_set_muted(som, mudo);
}

static void trocaSom(const std::string &id)
{
	obs_volmeter_detach_source(medidor);
	obs_set_output_source(1, nullptr);
	if (som) obs_source_release(som);
	som = nullptr;
	somId = id;
	if (id.empty())
		return;
	obs_data_t *s = obs_data_create();
	if (id == TESTE) {
		som = obs_source_create("oc_som_teste", "Som de teste", s, nullptr);
	} else {
		obs_data_set_string(s, "device_id", id.c_str());
		som = obs_source_create("wasapi_input_capture", "Mesa de som", s, nullptr);
	}
	obs_data_release(s);
	if (!som) {
		erro("Não consegui abrir essa entrada de som.");
		return;
	}
	aplicaVolume();
	obs_set_output_source(1, som);
	obs_volmeter_attach_source(medidor, som);
}

static void nivel(void *, const float *, const float *pico, const float *entrada)
{
	static std::atomic<uint64_t> ultimo{0};
	const uint64_t agora = os_gettime_ns();
	if (agora - ultimo < 50000000ULL)
		return;
	ultimo = agora;
	float p = -INFINITY, e = -INFINITY;
	for (int i = 0; i < 2; i++) {
		p = std::max(p, pico[i]);
		e = std::max(e, entrada[i]);
	}
	Json().s("ev", "nivel").n("pico", std::isfinite(p) ? p : -100).n("entrada", std::isfinite(e) ? e : -100).envia();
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
		if (!id || !*id)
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
	if (!carrega("image-source") || !carrega("win-dshow") || !carrega("win-wasapi"))
		return false;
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
	cenaH = obs_scene_create("Horizontal");
	cenaV = obs_canvas_scene_create(telaV, "Vertical");
	obs_set_output_source(0, obs_scene_get_source(cenaH));
	obs_canvas_set_channel(telaV, 0, obs_scene_get_source(cenaV));

	medidor = obs_volmeter_create(OBS_FADER_LOG);
	obs_volmeter_add_callback(medidor, nivel, nullptr);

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
	if (medidor) {
		trocaSom("");
		obs_volmeter_remove_callback(medidor, nivel, nullptr);
		obs_volmeter_destroy(medidor);
	}
	trocaCamera("");
	obs_set_output_source(0, nullptr);
	if (telaV) obs_canvas_set_channel(telaV, 0, nullptr);
	if (cenaV) obs_scene_release(cenaV);
	if (cenaH) obs_scene_release(cenaH);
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
	uint32_t lAnt = 0, aAnt = 0;
	os_cpu_usage_info_t *cpu = os_cpu_usage_info_start();
	while (rodando) {
		for (int i = 0; i < 10 && rodando; i++)
			std::this_thread::sleep_for(100ms);
		if (!rodando) break;
		std::lock_guard<std::mutex> g(estudioMx);
		const uint32_t l = camera ? obs_source_get_width(camera) : 0;
		const uint32_t a = camera ? obs_source_get_height(camera) : 0;
		if (l != lAnt || a != aAnt) {
			lAnt = l;
			aAnt = a;
			enquadra(); // a câmera só informa o tamanho depois de abrir
		}
		Json().s("ev", "estado").n("fps", obs_get_active_fps()).n("cpu", os_cpu_usage_info_query(cpu))
			.i("perdidos", obs_get_lagged_frames()).i("camL", l).i("camA", a)
			.s("camera", cameraId).s("som", somId).envia();
	}
	os_cpu_usage_info_destroy(cpu);
}

static void comando(obs_data_t *c)
{
	const std::string n = obs_data_get_string(c, "cmd");
	std::lock_guard<std::mutex> g(estudioMx);
	if (n == "listar") listaAparelhos();
	else if (n == "camera") trocaCamera(obs_data_get_string(c, "id"));
	else if (n == "som") trocaSom(obs_data_get_string(c, "id"));
	else if (n == "volume") { volume = std::clamp(obs_data_get_double(c, "v"), 0.0, 1.0); aplicaVolume(); }
	else if (n == "mudo") { mudo = obs_data_get_bool(c, "v"); aplicaVolume(); }
	else if (n == "recorte") { recorte = std::clamp(obs_data_get_double(c, "x"), 0.0, 1.0); enquadra(); }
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
