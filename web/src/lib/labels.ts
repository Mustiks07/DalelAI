import type { ApiErrorInfo } from "../api/client";
import type { AnswerStatus, ClaimStatus } from "../api/types";

// Kazakh wording for every state the API can return. Statuses are always
// written in words; colour and icon only repeat what the words say.

export const ANSWER_STATUS: Record<AnswerStatus, { label: string; hint: string; tone: Tone }> = {
  complete: {
    label: "Толық жауап",
    hint: "Сұрақтың әр бөлігіне корпустан негіз табылды.",
    tone: "supported",
  },
  partial: {
    label: "Ішінара жауап",
    hint: "Кейбір бөліктерге негіз табылмады. Расталған бөліктер сақталды, жетіспейтіні төменде белгіленген.",
    tone: "missing",
  },
  insufficient: {
    label: "Негіз жеткіліксіз",
    hint: "Корпустағы актілерден бұл сұраққа жауап беретін норма табылмады.",
    tone: "missing",
  },
  unverified: {
    label: "Тексерілмеген жауап",
    hint: "Жауап дереккөзсіз берілген. Оны заң мәтінімен салыстыруға болмайды.",
    tone: "unverified",
  },
};

export type Tone = ClaimStatus | "error" | "neutral";

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; hint: string }> = {
  supported: { label: "Расталды", hint: "Тұжырымды заң мәтініндегі дәйексөз растайды." },
  conditional: { label: "Шартқа байланысты", hint: "Тұжырым белгілі бір мән-жай болғанда ғана дұрыс." },
  missing: { label: "Дерек жетіспейді", hint: "Бұл бөлікке жауап беретін норма немесе мән-жай жоқ." },
  conflict: { label: "Қайшылық", hint: "Нормалар бір-біріне қайшы келетін сияқты: екеуін де салыстырыңыз." },
  unverified: { label: "Тексерілмеген", hint: "Тұжырым дереккөзбен расталмаған." },
};

export function claimStatus(status: string): { label: string; hint: string; tone: Tone } {
  const known = CLAIM_STATUS[status as ClaimStatus];
  return known ? { ...known, tone: status as ClaimStatus } : { label: status, hint: "", tone: "neutral" };
}

export function answerStatus(status: string): { label: string; hint: string; tone: Tone } {
  return ANSWER_STATUS[status as AnswerStatus] ?? { label: status, hint: "", tone: "neutral" };
}

export function actStatus(status: string): string {
  if (status === "in_force") return "Қолданыстағы акт";
  if (status === "repealed") return "Күшін жойған акт";
  return status;
}

// Codes returned by dalel/server.py that need their own explanation.
const CODE_TEXT: Record<string, { title: string; body: string }> = {
  model_busy: {
    title: "Модель бос емес",
    body: "Жергілікті модель басқа сұрауды өңдеп жатыр. Біраздан соң қайталаңыз. Бұл құқықтық жауап емес.",
  },
  invalid_model_response: {
    title: "Модель жауабы тексеруден өтпеді",
    body: "Модель жауап берді, бірақ ол дереккөзбен тексеруден өтпегендіктен көрсетілмейді. Бұл техникалық ақау, құқықтық жауап емес. Қайталап көріңіз.",
  },
  incomplete_generation: {
    title: "Модель жауабын аяқтамады",
    body: "Жауап толық жасалмады, сондықтан көрсетілмейді. Бұл техникалық ақау, құқықтық жауап емес. Қайталап көріңіз.",
  },
  context_overflow: {
    title: "Үзінділер модельге сыймады",
    body: "Табылған мәтін модель контекстінің шегінен асты. Сұрақты қысқартып немесе бөліктерге бөліп қайталаңыз. Табылған баптарды ашуға болады.",
  },
  index_unavailable: {
    title: "Заңдар индексі дайын емес",
    body: "Сервер іздеу индексін аша алмады, сондықтан каталог пен іздеу жұмыс істемейді. Индексті дайындап, серверді қайта іске қосу керек.",
  },
  invalid_question: {
    title: "Сұрақтың ұзындығы жарамсыз",
    body: "Сұрақ бос болмауы және 1800 таңбадан аспауы керек.",
  },
};

export function errorText(e: ApiErrorInfo): { title: string; body: string } {
  const byCode = CODE_TEXT[e.code];
  if (byCode) return byCode;
  switch (e.kind) {
    case "network":
      return {
        title: "Жергілікті сервер жауап бермейді",
        body: "Дәлел серверінің (127.0.0.1:8070) іске қосылғанын тексеріп, қайталаңыз.",
      };
    case "aborted":
      return e.code === "interrupted"
        ? { title: "Сұрау үзілді", body: "Бет қайта жүктелгенде сұрау аяқталмай қалды. Қайта жіберуге болады." }
        : { title: "Сұрау тоқтатылды", body: "Жауап күтуді өзіңіз тоқтаттыңыз. Қайта жіберуге болады." };
    case "model":
      return {
        title: "Тіл моделі қолжетімсіз",
        body: "Бұл техникалық ақау, құқықтық жауап емес. Табылған баптарды ашуға және каталогты қарауға болады; жауапты кейін қайталаңыз.",
      };
    case "timeout":
      return { title: "Күту уақыты бітті", body: "Модель белгіленген уақытта жауап бермеді. Бұл техникалық ақау, қайталап көріңіз." };
    case "expired":
      return { title: "Сынақтың мерзімі өтті", body: "Сервер бұл сынақты енді сақтамайды. Сол сұрақпен жаңа сынақ бастаңыз." };
    case "not_found":
      return { title: "Табылмады", body: "Сұралған жазба серверде жоқ." };
    case "invalid":
      return { title: "Сұрау қабылданбады", body: "Сервер жіберілген деректерді тексеруден өткізбеді." };
    default:
      return { title: "Техникалық қате", body: "Сервер сұрауды өңдей алмады. Бұл құқықтық жауап емес." };
  }
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "белгісіз";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : value;
}

export function formatDateTime(iso: string | number | undefined): string {
  if (iso === undefined) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function seconds(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1).replace(".", ",")} с` : `${Math.round(s)} с`;
}

export function shortSnapshot(snapshot: string | undefined): string {
  return snapshot ? snapshot.slice(0, 7) : "белгісіз";
}

/** "1 нұсқа" style labels: version numbers are shown from 1. */
export function versionLabel(index: number, basedOn: number | null): string {
  return index === 0 || basedOn === null ? "Бастапқы мән-жай" : `${index + 1}-нұсқа`;
}

export function docIdOf(chunkId: string): string {
  const i = chunkId.lastIndexOf("#");
  return i === -1 ? chunkId : chunkId.slice(0, i);
}
