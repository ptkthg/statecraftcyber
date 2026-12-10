import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prisma } from '../lib/prisma';
import { requireLocalDatabase } from '../lib/publication/local-database';
import { exportNewsPackage } from '../lib/news-chatgpt';
import { positiveInteger } from '../lib/ai/claude-client';

// STATECRAFT_NOTIFY=1: a saída vira a mensagem do agendador; NO_REPLY suprime o aviso.
const notify = process.env.STATECRAFT_NOTIFY === '1';

async function main() {
  requireLocalDatabase();
  const now = new Date();
  const pack = await exportNewsPackage(prisma, { now, limit: positiveInteger(process.env.NEWS_CHATGPT_PER_PACKAGE, 8) });
  if (!pack) { console.log(notify ? 'NO_REPLY' : JSON.stringify({ pautas: 0 })); return; }
  const outbox = join(process.cwd(), 'data/chatgpt/outbox');
  await mkdir(outbox, { recursive: true });
  await mkdir(join(process.cwd(), 'data/chatgpt/inbox'), { recursive: true });
  const stem = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const pacote = join(outbox, stem + '.md');
  await writeFile(pacote, pack.markdown, { encoding: 'utf8', flag: 'wx' });
  await writeFile(join(outbox, stem + '.manifest.json'), JSON.stringify(pack.manifest, null, 2), { encoding: 'utf8', flag: 'wx' });
  const pautas = pack.manifest.itens.length, respostaEm = join(process.cwd(), 'data/chatgpt/inbox');
  console.log(notify ? `Pacote do Statecraft pronto: ${pautas} pautas.\n\n1. Abra: ${pacote}\n2. Cole tudo no ChatGPT.\n3. Salve a resposta como arquivo .txt em: ${respostaEm}` : JSON.stringify({ pautas, pacote, respostaEm }));
}
main().catch(error => { console.error('news_chatgpt_export_failed:' + (error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'database_or_filesystem_error')); process.exitCode = 2; }).finally(() => prisma.$disconnect());
