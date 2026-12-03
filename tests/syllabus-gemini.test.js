import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDraft } from '../syllabus-draft.js';
import { createSyllabusGenerator } from '../syllabus-gemini.js';

const evidence = 'Кассовый разрыв возникает из-за несовпадения сроков поступлений и платежей.';
const text = `Тема 1. Денежный поток
${evidence}

Вопрос: Как называют деньги, поступающие от покупателей?
A) Поступления
B) Резервы
C) Активы
D) Расходы
Ответ: A

Тема 2. Астрономия
Марс движется по эллиптической орбите, подобно другим планетам Солнечной системы.`;
const topics = ['Денежный поток'];
const draft = {
  text: 'Выплаты поставщикам нужны раньше, чем покупатели переведут деньги. Какой риск возникает?',
  options: ['Кассовый разрыв', 'Избыток запасов', 'Падение выручки', 'Рост себестоимости'],
  correct: 0,
  passageId: 1,
  evidence,
  explanation: 'Даты поступлений сдвинуты за дату обязательных платежей.',
};

test('Gemini получает выбранные учебные фрагменты и возвращает черновик с цитатой', async () => {
  let calls = 0;
  const generator = createSyllabusGenerator({ apiKey: 'synthetic-key', request: async (url, config) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(config.headers['x-goog-api-key'], 'synthetic-key');
    const body = JSON.parse(config.body);
    assert.equal(body.model, 'gemini-3.1-flash-lite');
    assert.equal(body.store, false);
    assert.equal(body.response_format.mime_type, 'application/json');
    const input = JSON.parse(body.input);
    assert.equal(input.count, 3);
    assert.equal(input.passages.length, 1);
    assert.equal(input.passages[0].text, evidence);
    assert.equal(input.passages[0].topic, topics[0]);
    const questions = [draft, { ...draft, evidence: 'Цитата, за пределами оригинального учебного материала.' }, {
      ...draft, text: 'Как называется финансовая ситуация «Кассовый разрыв»?',
    }];
    return new Response(JSON.stringify({ status: 'completed', steps: [{ type: 'model_output',
      content: [{ type: 'text', text: JSON.stringify({ questions }) }] }] }));
  } });
  const local = await generator.generate(text, topics, 4);
  assert.equal(calls, 0);
  assert.equal(local.questions[0].type, 'authored');
  const result = await generator.generate(text, topics, 4, { useGemini: true });
  assert.equal(calls, 1);
  assert.deepEqual(result.gemini, { status: 'ok', count: 1 });
  assert.deepEqual(result.questions[0].options, ['Поступления', 'Резервы', 'Активы', 'Расходы']);
  const generated = result.drafts.find(q => q.type === 'gemini');
  assert.equal(generated.options[generated.correct], 'Кассовый разрыв');
  assert.equal(generated.sourceExcerpt, evidence);
  assert.equal(assessDraft(generated).ready, false);
  assert.equal(assessDraft({ ...generated, reviewed: true }).ready, true);
});

test('локальный импорт работает при занятом Gemini, после 429 и при недоступности', async () => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const generator = createSyllabusGenerator({ apiKey: 'synthetic-key', request: async () => { calls++; return pending.promise; } });
  const initial = generator.generate(text, topics, 4, { useGemini: true });
  const concurrent = await generator.generate(text, topics, 4, { useGemini: true });
  assert.equal(concurrent.gemini.status, 'busy');
  assert.equal(concurrent.questions.length, 1);
  pending.resolve(new Response('', { status: 429 }));
  const fallback = await initial;
  assert.equal(fallback.gemini.status, 'quota');
  assert.equal(fallback.questions.length, 1);
  assert.equal((await generator.generate(text, topics, 1, { useGemini: true })).gemini.status, 'authored');
  assert.equal(calls, 1);
  const disabled = createSyllabusGenerator({ apiKey: '' });
  assert.equal((await disabled.generate(text, topics, 4, { useGemini: true })).gemini.status, 'unavailable');
});
