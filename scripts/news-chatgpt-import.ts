import { mkdir, readdir, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { prisma } from '../lib/prisma';
import { requireLocalDatabase } from '../lib/publication/local-database';
import { importNewsReply, parseReply, type Manifest, type ManifestItem, type Outcome } from '../lib/news-chatgpt';

const MAX_BYTES = 2 * 1024 * 1024;
const root = join(process.cwd(), 'data/chatgpt');
// STATECRAFT_NOTIFY=1: a saída vira a mensagem do agendador; NO_REPLY suprime o aviso.
const notify = process.env.STATECRAFT_NOTIFY === '1';

async function loadManifest() {
  const items = new Map<string, ManifestItem>();
  const names = (await readdir(join(root, 'outbox')).catch(() => [] as string[])).filter(name => name.endsWith('.manifest.json')).sort();
  for (const name of names) for (const item of (JSON.parse(await readFile(join(root, 'outbox', name), 'utf8')) as Manifest).itens) items.set(item.slug, item);
  return items;
}

async function main() {
  requireLocalDatabase();
  const inbox = join(root, 'inbox');
  const files = (await readdir(inbox).catch(() => [] as string[])).filter(name => /\.(json|txt|md)$/i.test(name)).sort();
  if (!files.length) { console.log(notify ? 'NO_REPLY' : JSON.stringify({ arquivos: 0 })); return; }
  const manifest = await loadManifest();
  await mkdir(join(inbox, 'done'), { recursive: true });
  const summary: { arquivo: string; erro?: string; resultados?: Outcome[] }[] = [];
  for (const name of files) {
    const path = join(inbox, name);
    if ((await stat(path)).size > MAX_BYTES) { summary.push({ arquivo: name, erro: 'arquivo_grande_demais' }); continue; }
    let items: unknown[];
    try { items = parseReply(await readFile(path, 'utf8')); } catch { summary.push({ arquivo: name, erro: 'resposta_sem_json' }); continue; }
    const resultados = await importNewsReply(prisma, items, manifest);
    summary.push({ arquivo: name, resultados });
    // Pauta adiada (editor sem cota) mantém o arquivo na caixa de entrada; a reimportação pula o que já foi publicado.
    if (!resultados.some(r => r.status === 'deferred')) await rename(path, join(inbox, 'done', Date.now() + '-' + name));
  }
  const all = summary.flatMap(s => s.resultados ?? []);
  const count = (status: Outcome['status']) => all.filter(r => r.status === status).length;
  const totals = { publicadas: count('published'), emHold: count('hold'), rejeitadas: count('rejected'), puladas: count('skipped'), adiadas: count('deferred') };
  if (!notify) { console.log(JSON.stringify({ ...totals, detalhes: summary }, null, 2)); return; }
  const errors = summary.filter(s => s.erro).map(s => `${s.arquivo}: ${s.erro}`);
  // Pauta que só continua adiada não gera aviso repetido a cada rodada.
  if (!totals.publicadas && !totals.emHold && !totals.rejeitadas && !errors.length) { console.log('NO_REPLY'); return; }
  console.log([`Importação do Statecraft: ${totals.publicadas} aprovadas, ${totals.emHold} em espera, ${totals.rejeitadas} rejeitadas, ${totals.adiadas} adiadas.`, ...errors].join('\n'));
}
main().catch(error => { console.error('news_chatgpt_import_failed:' + (error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'database_or_filesystem_error')); process.exitCode = 2; }).finally(() => prisma.$disconnect());
