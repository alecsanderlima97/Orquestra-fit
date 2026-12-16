import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(new URL(".", import.meta.url).pathname, "..");
const outputDir = path.join(root, "public", "tutorials");
const workDir = "/tmp/orquestra-fit-tutorial-build";
const voice = process.env.TUTORIAL_VOICE || "slt";

fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

const tutorials = [
  {
    key: "cadastro-aluno",
    eyebrow: "01 · ALUNOS",
    title: "Cadastro completo do aluno",
    voiceText: "Neste vídeo, vamos cadastrar um aluno do começo ao fim. Abra Alunos e toque em Novo aluno. Na primeira etapa, informe o nome completo e o WhatsApp. Avance para Plano. Escolha o plano ou deixe sem plano se for completar depois. Defina a data de início. O sistema calcula o fim e o vencimento pela periodicidade, mas você pode alterar a data final. Informe desconto, matrícula e forma de pagamento. Se já recebeu, marque o pagamento correto. Se ainda não recebeu, deixe pendente. O valor da mensalidade e da matrícula é lançado automaticamente no Financeiro. Revise os dados e salve. Depois de salvar, o gestor continua podendo editar o cadastro, mesmo que o aluno ainda não tenha confirmado o e-mail. O código de acesso só libera a entrada do aluno; ele não bloqueia a edição do gestor. Para corrigir plano, desconto, vencimento ou pagamento, abra o cadastro do aluno e salve novamente.",
    slides: [
      ["Abra Alunos e comece", "Alunos → Novo aluno", "Informe nome completo e WhatsApp", "Avance somente depois de conferir os dados"],
      ["Defina o plano", "Escolha um plano ou deixe sem plano", "Informe início e fim do plano", "O vencimento é calculado e pode ser alterado"],
      ["Registre o financeiro", "Desconto e taxa de inscrição são opcionais", "Marque a forma de pagamento", "Pago ou pendente: o lançamento vai para o Financeiro"],
      ["Salve com segurança", "Revise o resumo antes de concluir", "O gestor pode editar depois", "O código de acesso não bloqueia alterações do gestor"],
      ["Corrija quando precisar", "Abra o cadastro do aluno", "Altere plano, desconto, datas ou pagamento", "Salve novamente para atualizar o histórico"],
    ],
  },
  {
    key: "financeiro",
    eyebrow: "02 · FINANCEIRO",
    title: "Planos, cobranças e recebimentos",
    voiceText: "Este é o fluxo do Financeiro. Na visão financeira, confira receita, despesas, resultado e valores em aberto. Em Planos e mensalidades, crie um plano com nome, valor, periodicidade e taxa de inscrição. O campo de entradas por semana é um limite, não uma agenda. Se colocar três, o aluno pode entrar em quaisquer três dias da semana. Se deixar vazio, não há limite semanal. Não é necessário escolher segunda, quarta ou sexta. Depois, use Nova cobrança para lançar uma mensalidade, matrícula ou serviço. Escolha aluno, vencimento e valor. O lançamento aparece no acompanhamento. Ao receber, clique em Receber, informe o valor e a forma de pagamento. Pagamentos parciais deixam o saldo aberto. Se precisar, use Parcelar e confira as datas. Assim, o cadastro e o Financeiro permanecem conectados, sem lançamento duplicado.",
    slides: [
      ["Leia o mês primeiro", "Confira receita recebida", "Compare despesas, resultado e valores em aberto", "Use os filtros para encontrar o que vence"],
      ["Crie um plano", "Nome, valor e periodicidade", "Taxa de inscrição quando houver", "Plano define a regra usada no cadastro"],
      ["Limite semanal, sem agenda", "3 entradas = quaisquer 3 dias da semana", "5 entradas = quaisquer 5 dias", "Em branco = sem limite semanal"],
      ["Gere uma cobrança", "Escolha aluno, tipo e vencimento", "Mensalidade, matrícula ou serviço", "O lançamento aparece no acompanhamento"],
      ["Receba e confira", "Informe valor e forma de pagamento", "Pagamento parcial mantém o saldo aberto", "Use Parcelar quando precisar dividir"],
    ],
  },
  {
    key: "montagem-treinos",
    eyebrow: "03 · TREINOS",
    title: "Monte treinos A, B e C",
    voiceText: "Neste vídeo, vamos montar um treino A, B ou C para um aluno. Abra Treinos e selecione o aluno. Escolha montar do zero ou usar um treino salvo na galeria. Ao montar do zero, selecione o código do treino e clique em Exercício ou GIF. Pesquise pelo nome em português, inglês ou parte do nome. Prefira exercícios da biblioteca que já têm nome, grupo muscular e GIF vinculados. Se não encontrar, crie um exercício e vincule o GIF uma única vez. Adicione os exercícios na ordem da ficha. Ajuste séries, repetições, carga e intervalo apenas quando necessário. Revise em Ver em execução. Na etapa Salvar, informe o nome e a categoria. Salve na galeria para reutilizar depois, envie diretamente para o aluno ou salve e envie de uma vez. A ficha A, B ou C não fica presa a dias fixos: o aluno segue a sequência nos dias em que conseguir treinar. Depois, você pode abrir o treino publicado e trocar exercícios sem montar tudo novamente.",
    slides: [
      ["Escolha o aluno", "Abra Treinos e selecione o cadastro", "Monte do zero ou use a galeria", "A sequência não fica presa a um dia da semana"],
      ["Adicione exercícios", "Exercício ou GIF abre a biblioteca", "Busque em português, inglês ou por trecho", "A biblioteca já traz nome, músculo e GIF"],
      ["Ajuste só o necessário", "Organize a ordem da ficha", "Confira séries, repetições e intervalo", "Use Ver em execução para revisar"],
      ["Salve do jeito certo", "Informe nome e categoria", "Salvar na galeria reutiliza depois", "Enviar publica para o aluno"],
      ["Edite sem recomeçar", "Abra Treinos publicados", "Troque exercícios quando precisar", "O histórico continua vinculado ao aluno"],
    ],
  },
];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]);
}

function wrap(text, max = 52) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (line && `${line} ${word}`.length > max) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

function slideSvg(tutorial, slide, index) {
  const bulletLines = slide.slice(1).flatMap((item) => wrap(item));
  const bulletMarkup = bulletLines.map((line, lineIndex) => {
    const y = 285 + lineIndex * 47;
    const bullet = lineIndex === 0 || !line.startsWith(" ") ? `<circle cx="150" cy="${y - 7}" r="6" fill="#e4ad62"/>` : "";
    return `${bullet}<text x="180" y="${y}" fill="#ebe6dd" font-size="25" font-family="DejaVu Sans, sans-serif">${escapeXml(line)}</text>`;
  }).join("\n");
  const progress = ((index + 1) / tutorial.slides.length) * 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#080a0b"/>
  <rect x="0" y="0" width="1280" height="12" fill="#d49b4f"/>
  <text x="80" y="74" fill="#d7a65f" font-size="17" font-weight="700" letter-spacing="4" font-family="DejaVu Sans, sans-serif">${escapeXml(tutorial.eyebrow)}</text>
  <text x="80" y="142" fill="#f2eee6" font-size="43" font-weight="700" font-family="DejaVu Sans, sans-serif">${escapeXml(slide[0])}</text>
  <rect x="80" y="192" width="1120" height="386" rx="18" fill="#15191b" stroke="#4d4031" stroke-width="2"/>
  <rect x="80" y="192" width="13" height="386" rx="6" fill="#d49b4f"/>
  <circle cx="150" cy="245" r="28" fill="#3a2a1c" stroke="#d49b4f" stroke-width="2"/>
  <text x="150" y="254" text-anchor="middle" fill="#f2d4a3" font-size="24" font-weight="700" font-family="DejaVu Sans, sans-serif">${String(index + 1).padStart(2, "0")}</text>
  ${bulletMarkup}
  <text x="80" y="638" fill="#8f9ba0" font-size="18" font-family="DejaVu Sans, sans-serif">${escapeXml(tutorial.title)} · narração guiada</text>
  <rect x="80" y="674" width="1120" height="6" rx="3" fill="#2d3335"/><rect x="80" y="674" width="${1120 * progress / 100}" height="6" rx="3" fill="#d49b4f"/>
  </svg>`;
}

function run(command, args) {
  execFileSync(command, args, { stdio: "ignore" });
}

for (const tutorial of tutorials) {
  const tutorialDir = path.join(workDir, tutorial.key);
  fs.mkdirSync(tutorialDir, { recursive: true });
  const textPath = path.join(tutorialDir, "voice.txt");
  const audioPath = path.join(tutorialDir, "voice.wav");
  fs.writeFileSync(textPath, tutorial.voiceText, "utf8");
  run("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `flite=textfile=${textPath}:voice=${voice}`, "-af", "atempo=0.9", "-ar", "44100", "-ac", "2", audioPath]);
  const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", audioPath], { encoding: "utf8" }).trim());
  const segmentDuration = Math.max(5, duration / tutorial.slides.length);
  const segments = [];
  for (let index = 0; index < tutorial.slides.length; index += 1) {
    const svgPath = path.join(tutorialDir, `slide-${index}.svg`);
    const segmentPath = path.join(tutorialDir, `segment-${index}.mp4`);
    fs.writeFileSync(svgPath, slideSvg(tutorial, tutorial.slides[index], index), "utf8");
    run("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-i", svgPath, "-t", String(segmentDuration), "-r", "30", "-an", "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "fast", "-crf", "23", segmentPath]);
    segments.push(segmentPath);
  }
  const concatPath = path.join(tutorialDir, "segments.txt");
  fs.writeFileSync(concatPath, `${segments.map((segment) => `file '${segment}'`).join("\n")}\n`, "utf8");
  const silentPath = path.join(tutorialDir, "silent.mp4");
  const outputPath = path.join(outputDir, `${tutorial.key}.mp4`);
  run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concatPath, "-c", "copy", silentPath]);
  run("ffmpeg", ["-y", "-loglevel", "error", "-i", silentPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", outputPath]);
  const finalDuration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outputPath], { encoding: "utf8" }).trim());
  console.log(`${tutorial.key}: ${finalDuration.toFixed(1)}s`);
}
