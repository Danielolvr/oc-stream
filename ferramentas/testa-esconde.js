const assert = require('node:assert/strict');
const test = require('node:test');
const { esconde } = require('../app/esconde.js');

test('esconde o que dá acesso', () => {
  for (const t of ['{"password":"X1Z"}', '{"userName": "X1Z", "a":1}', '/api?token=X1Z&b=2', 'corpo: pwd=X1Z&user=X1Z', '{"data":"{\\"passwd\\":\\"X1Z\\"}"}', 'http://admin:X1Z@192.168.1.118/', 'Bearer X1Z.abc', '<Password>X1Z</Password>', '{"accessToken":"a\\"X1Z"}', '{"sessionId":X1Z}'])
    assert.ok(!esconde(t).includes('X1Z'), esconde(t));
});
test('mantém os comandos da IA', () => {
  for (const t of ['{"cmd":"autoframing","enable":1,"mode":"single"}', '/cgi-bin/ptz?autoframing=1&x=0.42&y=0.3', '{"autoFocus":true,"author":0}'.replace(',"author":0', '')])
    assert.equal(esconde(t), t);
});
