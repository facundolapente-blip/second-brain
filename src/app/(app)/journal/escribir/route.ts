import { writeOnDay } from "@/lib/journal-actions";

export const dynamic = "force-dynamic";

/** /journal/escribir: crea una entrada nueva (arranca con la fecha de hoy). Para el atajo del ícono de la app. */
export async function GET() {
  // writeOnDay pide sesión y termina redirigiendo al editor.
  await writeOnDay(undefined, true);
  return new Response(null, { status: 204 });
}
