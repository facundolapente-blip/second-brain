/**
 * Plantillas del journal (pedido de Facu, 2026-12-10): preguntas guía opcionales que se
 * ofrecen con la entrada vacía. Van en negrita (`**…**`, ver journal-format.ts) con un
 * renglón libre debajo de cada una para contestar.
 */
export type JournalTemplate = { id: string; label: string; questions: string[] };

export const JOURNAL_TEMPLATES: JournalTemplate[] = [
  { id: "dia", label: "Cómo fue el día", questions: ["¿Qué salió bien hoy?", "¿Qué me costó?", "¿Qué aprendí?"] },
  { id: "gratitud", label: "Agradecer", questions: ["Hoy agradezco por…", "Alguien que me hizo bien hoy:", "Algo chico que disfruté:"] },
  { id: "manana", label: "Para mañana", questions: ["¿Cómo me fue con lo que quería hacer?", "¿Qué quiero que pase mañana?", "¿Qué voy a dejar de lado?"] },
  { id: "cabeza", label: "Lo que tengo en la cabeza", questions: ["¿Qué me tiene pensando?", "¿Qué está en mis manos?", "¿Qué no?"] },
];

/** El texto de la plantilla (con marcas) y dónde va el cursor: el renglón después de la primera pregunta. */
export function templateBody(t: JournalTemplate): { body: string; caret: number } {
  const body = t.questions.map((q) => `**${q}**\n\n`).join("\n");
  return { body, caret: t.questions[0].length + 1 };
}
