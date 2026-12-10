import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ review: vi.fn() }));
vi.mock('../lib/prisma', () => ({ prisma: {} }));
vi.mock('../lib/intelligence/editorial-validation', async original => {
  const real = await original<typeof import('../lib/intelligence/editorial-validation')>();
  mocks.review.mockImplementation(real.reviewEditorial);
  return { ...real, reviewEditorial: mocks.review };
});
import { exportNewsPackage, importNewsReply, parseReply, type ManifestItem } from '../lib/news-chatgpt';
import { newsEvidence, newsForPublication } from '../lib/publication/news';
import { sourceDigest } from '../lib/intelligence/text-validation';
import type { NewsArticle } from '../lib/news-feeds';

const now = new Date('2026-11-25T15:00:00Z');
const article = (slug: string, publishedAt = '2026-11-25T10:00:00Z'): NewsArticle => ({ id: slug, slug, title: 'Microsoft fixed a flaw.', summary: 'Apply the documented update.', content: 'Microsoft fixed a flaw. Apply the documented update.', source: 'Microsoft', url: 'https://example.org/' + slug, publishedAt, sourceRegion: 'Global', type: 'Vulnerabilidade', tags: [], cves: [], importance: 1 });
const reply = (slug: string, over: Record<string, unknown> = {}) => ({ slug, chamada: 'Microsoft corrige falha', linhaFina: 'A correção está disponível.', lide: 'Segundo Microsoft, há uma correção.', corpo: 'Aplique a correção documentada.', porQueImporta: 'Avaliação Statecraft: priorize a correção.', fatosUsados: [{ texto: 'Microsoft corrige falha', trechoDaFonte: 'Microsoft fixed a flaw.' }], ...over });
const manifestFor = (...articles: NewsArticle[]) => new Map<string, ManifestItem>(articles.map(a => [a.slug, { slug: a.slug, sourceDigest: sourceDigest(newsEvidence(a)), persona: 'helena-duarte' }]));
const approve = () => mocks.review.mockImplementationOnce(async (_s, _c, _p, report) => ({ ...report, publishable: true, state: 'published', reason: 'approved', editorDecision: 'publicar', claims: [{ texto: 'Microsoft corrige falha', trechoDaFonte: 'Microsoft fixed a flaw.', situacao: 'apoiada' }] }));
function fakeDb(articles: NewsArticle[], cache: Record<string, unknown>[] = []) {
  const upsert = vi.fn(async () => ({}));
  const db = { newsArticleRecord: { findMany: vi.fn(async () => articles.map(a => ({ slug: a.slug, payload: a }))) }, newsCache: { findMany: vi.fn(async () => cache), upsert }, cveCache: { findMany: vi.fn(async () => []) } } as unknown as Parameters<typeof importNewsReply>[0];
  return { db, upsert };
}
beforeEach(() => vi.clearAllMocks());

it('exporta só as pautas pendentes e guarda o digest da fonte', async () => {
  const pending = article('pendente'), done = article('pronta');
  const published = { slug: 'pronta', persona: null, qualityReport: { policyVersion: 'editorial-v1', publishable: true, sourceDigest: sourceDigest(newsEvidence(done)) } };
  const pack = await exportNewsPackage(fakeDb([pending, done], [published]).db, { now });
  expect(pack?.manifest.itens).toEqual([{ slug: 'pendente', sourceDigest: sourceDigest(newsEvidence(pending)), persona: expect.any(String) }]);
  expect(pack?.markdown).toContain('slug: pendente');
  expect(pack?.markdown).not.toContain('slug: pronta');
  expect(pack?.markdown).toContain('Avaliação Statecraft:');
});
it('sem pauta pendente não gera pacote', async () => {
  expect(await exportNewsPackage(fakeDb([article('velha', '2026-11-01T10:00:00Z')]).db, { now })).toBeNull();
});
it('respeita o limite do pacote', async () => {
  const pack = await exportNewsPackage(fakeDb([article('a'), article('b'), article('c')]).db, { now, limit: 2 });
  expect(pack?.manifest.itens).toHaveLength(2);
});

it('lê a resposta em JSON puro, em bloco de código e em vários blocos', () => {
  const a = reply('a'), b = reply('b');
  expect(parseReply(JSON.stringify([a, b]))).toHaveLength(2);
  expect(parseReply('Aqui está:\n```json\n' + JSON.stringify([a, b]) + '\n```\nPronto.')).toHaveLength(2);
  expect(parseReply('```json\n' + JSON.stringify(a) + '\n```\n```json\n' + JSON.stringify(b) + '\n```')).toHaveLength(2);
  expect(() => parseReply('não tem json aqui')).toThrow('resposta_sem_json');
});

it('matéria válida é gravada como publicada e passa no filtro de publicação', async () => {
  const a = article('ok'), { db, upsert } = fakeDb([a]);
  approve();
  const out = await importNewsReply(db, [reply('ok')], manifestFor(a), { now, editorAvailable: true });
  expect(out).toEqual([{ slug: 'ok', status: 'published', reason: 'approved' }]);
  const saved = (upsert.mock.calls[0] as unknown as [{ create: Record<string, unknown> }])[0].create;
  expect(saved).toMatchObject({ title: 'Microsoft corrige falha', persona: 'helena-duarte', qualityReport: { state: 'published', writerModel: 'chatgpt-web', attempts: 1 } });
  const [shown] = newsForPublication([a], [saved as never]);
  expect(shown.title).toBe('Microsoft corrige falha');
  expect(shown.contentOrigin).toBe('automated');
});
it('número inventado fica em hold e preserva o original', async () => {
  const a = article('inventada'), { db, upsert } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('inventada', { corpo: 'Aplique a correção em 37 servidores.' })], manifestFor(a), { now, editorAvailable: true });
  expect(out[0]).toMatchObject({ status: 'hold', reason: 'deterministic_validation' });
  const saved = (upsert.mock.calls[0] as unknown as [{ create: Record<string, unknown> }])[0].create;
  expect(saved).toMatchObject({ title: 'Microsoft fixed a flaw.', porQueImporta: null });
});
it('trecho de fonte inexistente é barrado', async () => {
  const a = article('citacao'), { db } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('citacao', { fatosUsados: [{ texto: 'x', trechoDaFonte: 'Frase que a fonte nunca disse.' }] })], manifestFor(a), { now, editorAvailable: true });
  expect(out[0]).toMatchObject({ status: 'hold', reason: 'deterministic_validation' });
});
it('fonte alterada desde o pacote é rejeitada sem gravar', async () => {
  const sent = article('mudou'), { db, upsert } = fakeDb([{ ...sent, summary: 'Texto novo da fonte.' }]);
  const out = await importNewsReply(db, [reply('mudou')], manifestFor(sent), { now, editorAvailable: true });
  expect(out[0]).toMatchObject({ status: 'rejected', reason: 'fonte_mudou' });
  expect(upsert).not.toHaveBeenCalled();
});
it('slug fora do pacote e resposta fora do formato são rejeitados', async () => {
  const a = article('a'), { db, upsert } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('intruso'), { slug: 'a', chamada: 1 }], manifestFor(a), { now, editorAvailable: true });
  expect(out.map(o => o.reason)).toEqual(['slug_fora_do_pacote', 'schema']);
  expect(upsert).not.toHaveBeenCalled();
});
it('sem editor disponível a pauta espera sem gravar nem gastar tentativa', async () => {
  const a = article('espera'), { db, upsert } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('espera')], manifestFor(a), { now, editorAvailable: false });
  expect(out[0]).toMatchObject({ status: 'deferred', reason: 'editor_indisponivel' });
  expect(upsert).not.toHaveBeenCalled();
  expect(mocks.review).not.toHaveBeenCalled();
});
it('editor adiado por orçamento mantém a pauta para a próxima rodada', async () => {
  const a = article('orcamento'), { db, upsert } = fakeDb([a]);
  mocks.review.mockImplementationOnce(async (_s, _c, _p, report) => ({ ...report, state: 'hold', reason: 'deferred:period_budget' }));
  const out = await importNewsReply(db, [reply('orcamento')], manifestFor(a), { now, editorAvailable: true });
  expect(out[0]).toMatchObject({ status: 'deferred', reason: 'deferred:period_budget' });
  expect(upsert).not.toHaveBeenCalled();
});
it('reimportar matéria já publicada não regride nem regrava', async () => {
  const a = article('repetida');
  const done = { slug: 'repetida', persona: 'helena-duarte', qualityReport: { policyVersion: 'editorial-v1', publishable: true, sourceDigest: sourceDigest(newsEvidence(a)) } };
  const { db, upsert } = fakeDb([a], [done]);
  const out = await importNewsReply(db, [reply('repetida')], manifestFor(a), { now, editorAvailable: true });
  expect(out[0]).toMatchObject({ status: 'skipped', reason: 'ja_publicada' });
  expect(upsert).not.toHaveBeenCalled();
});
it('hold anterior soma tentativa', async () => {
  const a = article('retry'), { db, upsert } = fakeDb([a], [{ slug: 'retry', persona: null, qualityReport: { state: 'hold', attempts: 1 } }]);
  await importNewsReply(db, [reply('retry', { corpo: 'Aplique a correção em 37 servidores.' })], manifestFor(a), { now, editorAvailable: true });
  expect((upsert.mock.calls[0] as unknown as [{ create: { qualityReport: { attempts: number } } }])[0].create.qualityReport.attempts).toBe(2);
});

const audit = (over: Record<string, unknown> = {}) => ({ afirmacoes: [{ texto: 'Microsoft corrige falha', trechoDaFonte: 'Microsoft fixed a flaw.', situacao: 'apoiada' }], problemas: [], decisao: 'publicar', ...over });
const savedOf = (upsert: { mock: { calls: unknown[][] } }) => (upsert.mock.calls[0] as unknown as [{ create: Record<string, unknown> }])[0].create;
it('sem cota do Claude, a auditoria do ChatGPT aprova e fica registrada', async () => {
  const a = article('auditada'), { db, upsert } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('auditada', { auditoria: audit() })], manifestFor(a), { now, editorAvailable: false });
  expect(out[0]).toMatchObject({ status: 'published', reason: 'approved' });
  expect(mocks.review).not.toHaveBeenCalled();
  const saved = savedOf(upsert);
  expect(saved).toMatchObject({ qualityReport: { state: 'published', editorModel: 'chatgpt-web', writerModel: 'chatgpt-web', editorDecision: 'publicar' } });
  expect(newsForPublication([a], [saved as never])[0].contentOrigin).toBe('automated');
});
it('auditoria com afirmação sem apoio, trecho falso ou decisão de segurar não publica', async () => {
  for (const bad of [
    audit({ afirmacoes: [{ texto: 'Microsoft corrige falha', trechoDaFonte: 'Microsoft fixed a flaw.', situacao: 'sem_apoio' }] }),
    audit({ afirmacoes: [{ texto: 'Microsoft corrige falha', trechoDaFonte: 'Frase que a fonte nunca disse.', situacao: 'apoiada' }] }),
    audit({ afirmacoes: [{ texto: 'Afirmação que não está na matéria', trechoDaFonte: 'Microsoft fixed a flaw.', situacao: 'apoiada' }] }),
    audit({ decisao: 'segurar' }), audit({ afirmacoes: [] }), audit({ problemas: [{ item: 1, descricao: 'x' }] }),
  ]) {
    const a = article('ruim'), { db, upsert } = fakeDb([a]);
    const out = await importNewsReply(db, [reply('ruim', { auditoria: bad })], manifestFor(a), { now, editorAvailable: false });
    expect(out[0]).toMatchObject({ status: 'hold', reason: 'editor_validation' });
    expect(savedOf(upsert)).toMatchObject({ title: 'Microsoft fixed a flaw.', porQueImporta: null });
  }
});
it('auditoria não salva matéria que reprova na checagem determinística', async () => {
  const a = article('inventada2'), { db } = fakeDb([a]);
  const out = await importNewsReply(db, [reply('inventada2', { corpo: 'Aplique a correção em 37 servidores.', auditoria: audit() })], manifestFor(a), { now, editorAvailable: false });
  expect(out[0]).toMatchObject({ status: 'hold', reason: 'deterministic_validation' });
});
it('cota esgotada no meio do caminho cai na auditoria; sem auditoria, adia', async () => {
  const a = article('cota'), { db, upsert } = fakeDb([a]);
  const exhausted = async (_s: unknown, _c: unknown, _p: unknown, report: Record<string, unknown>) => ({ ...report, state: 'hold', reason: 'deferred:period_budget' });
  mocks.review.mockImplementationOnce(exhausted);
  expect((await importNewsReply(db, [reply('cota', { auditoria: audit() })], manifestFor(a), { now, editorAvailable: true }))[0]).toMatchObject({ status: 'published' });
  expect(savedOf(upsert)).toMatchObject({ qualityReport: { editorModel: 'chatgpt-web' } });
  mocks.review.mockImplementationOnce(exhausted);
  expect((await importNewsReply(db, [reply('cota')], manifestFor(a), { now, editorAvailable: true }))[0]).toMatchObject({ status: 'deferred' });
});
it('o pacote pede a auditoria e traz o manual do editor', async () => {
  const pack = await exportNewsPackage(fakeDb([article('a')]).db, { now });
  expect(pack?.markdown).toContain('"auditoria"');
  expect(pack?.markdown).toContain('editor de fechamento do Statecraft');
});

it('matéria aprovada continua publicável depois que o banco reordena as chaves', async () => {
  const a = article('jsonb'), { db, upsert } = fakeDb([a]);
  await importNewsReply(db, [reply('jsonb', { auditoria: audit() })], manifestFor(a), { now, editorAvailable: false });
  const saved = savedOf(upsert) as { sourceSnapshot: { editorialFields: Record<string, string> } };
  const fields = saved.sourceSnapshot.editorialFields;
  saved.sourceSnapshot.editorialFields = { lide: fields.lide, corpo: fields.corpo, chamada: fields.chamada, linhaFina: fields.linhaFina, porQueImporta: fields.porQueImporta };
  expect(newsForPublication([a], [saved as never])[0].contentOrigin).toBe('automated');
});
