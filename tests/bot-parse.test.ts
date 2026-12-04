import { describe, expect, it } from "vitest";
import { dayAtEnd, guessCategory, isDeleteReply, looksLikeExpense, looksLikePrice, parseBlock, parseCheckin, parseCommand, parseJournal, parseTask, quotedNoteText, sleepOf } from "@/lib/bot/parse";

const TODAY = "2026-10-19";

describe("atajos del bot (GG, TT, JJ)", () => {
  it("GG es un gasto y deja el resto tal cual (el + sigue adelante)", () => {
    expect(parseCommand("GG 350 almuerzo itau")).toEqual({ cmd: "gasto", rest: "350 almuerzo itau" });
    expect(parseCommand("gg +2450 sueldo")).toEqual({ cmd: "gasto", rest: "+2450 sueldo" });
  });

  it("TT es una tarea", () => {
    expect(parseCommand("TT llamar al banco viernes")).toEqual({ cmd: "tarea", rest: "llamar al banco viernes" });
    expect(parseTask("llamar al banco viernes", TODAY)).toEqual({ title: "Llamar al banco", deadline: "2026-10-23" });
  });

  it("JJ, diario y journal van al journal", () => {
    expect(parseCommand("JJ hoy entrené").cmd).toBe("diario");
    expect(parseCommand("diario algo").cmd).toBe("diario");
    expect(parseCommand("Journal algo").cmd).toBe("diario");
  });

  it("un gasto sin atajo sigue siendo carga rápida", () => {
    expect(parseCommand("350 almuerzo")).toEqual({ cmd: null, rest: "350 almuerzo" });
  });
});

describe("parseJournal", () => {
  it("sin fecha: hoy, y no se come la palabra hoy ni ayer del texto", () => {
    expect(parseJournal("hoy entrené y me sentí bien", TODAY)).toEqual({ date: TODAY, text: "hoy entrené y me sentí bien" });
    expect(parseJournal("ayer fui al cine", TODAY)).toEqual({ date: TODAY, text: "ayer fui al cine" });
  });

  it("ayer solo en el primer renglón y el texto abajo va a ayer", () => {
    expect(parseJournal("ayer\n\nHoy me sentí más tranquilo", TODAY)).toEqual({ date: "2026-10-18", text: "Hoy me sentí más tranquilo" });
    expect(parseJournal("Ayer \r\ntexto", TODAY)).toEqual({ date: "2026-10-18", text: "texto" });
    expect(parseJournal("ayer. cena", TODAY)).toEqual({ date: "2026-10-18", text: "cena" });
  });

  it("con ayer: o ayer, va a ayer", () => {
    expect(parseJournal("ayer: cena con amigos", TODAY)).toEqual({ date: "2026-10-18", text: "cena con amigos" });
    expect(parseJournal("Ayer, cena", TODAY)).toEqual({ date: "2026-10-18", text: "cena" });
  });

  it("respeta los saltos de línea y avisa si falta el texto", () => {
    expect(parseJournal("primero\n\nsegundo", TODAY)).toEqual({ date: TODAY, text: "primero\n\nsegundo" });
    expect(parseJournal("ayer:", TODAY)).toHaveProperty("error");
  });
});

describe("fechas del bot", () => {
  it("acepta una fecha ISO al final", () => {
    expect(dayAtEnd(["pagar", "2026-10-25"], TODAY)).toEqual({ date: "2026-10-25", used: 1 });
  });
});

describe("día y hora en cualquier lugar (pedido de Facu)", () => {
  // TODAY = lunes 19/10/2026
  it("bloque con el día y la hora adelante", () => {
    expect(parseBlock("Domingo 17hs Estadio", TODAY)).toEqual({ title: "Estadio", date: "2026-10-25", startTime: "17:00", endTime: null });
    expect(parseBlock("mañana 18 gym", TODAY)).toEqual({ title: "Gym", date: "2026-10-20", startTime: "18:00", endTime: null });
    expect(parseBlock("jueves 18:30-20:30 ORT", TODAY)).toEqual({ title: "ORT", date: "2026-10-22", startTime: "18:30", endTime: "20:30" });
  });
  it("lo de siempre sigue igual", () => {
    expect(parseBlock("gym mañana 18", TODAY)).toEqual({ title: "Gym", date: "2026-10-20", startTime: "18:00", endTime: null });
    expect(parseBlock("capítulo 3", TODAY)).toEqual({ title: "Capítulo 3", date: TODAY, startTime: null, endTime: null });
  });
  it("un número suelto en el medio sin día no es una hora", () => {
    expect(parseBlock("gym 3 series", TODAY)).toEqual({ title: "Gym 3 series", date: TODAY, startTime: null, endTime: null });
  });
  it("tarea con el día adelante", () => {
    expect(parseTask("viernes llamar al banco", TODAY)).toEqual({ title: "Llamar al banco", deadline: "2026-10-23" });
  });
});

describe("mensajes sin comando (Notas)", () => {
  it("precio suelto después de un link de tienda", () => {
    for (const t of ["260 con envio", "250 con envío", "95 usd c/u", "$ 1.200", "u$s 40", "1500"]) expect(looksLikePrice(t), t).toBe(true);
    for (const t of ["350 almuerzo", "3 perfumes", "Curso nico gallusi", "260 con envio\notra cosa"]) expect(looksLikePrice(t), t).toBe(false);
  });
  it("gasto sin GG: un renglón que empieza con el monto y tiene palabras", () => {
    for (const t of ["350 almuerzo itau", "+750 disco prex", "usd 20 nafta", "$ 300 taxi"]) expect(looksLikeExpense(t), t).toBe(true);
    for (const t of ["+49 9286 9555-0", "3 perfumes\n3 libros", "https://youtu.be/abc", "Sauverox", "1500"]) expect(looksLikeExpense(t), t).toBe(false);
  });
});

describe("check-in por WhatsApp (CC)", () => {
  it("CC, checkin, check-in y animo son el check-in", () => {
    expect(parseCommand("CC animo 4").cmd).toBe("checkin");
    expect(parseCommand("checkin 4 3 2").cmd).toBe("checkin");
    expect(parseCommand("check-in 4").cmd).toBe("checkin");
    expect(parseCommand("Ánimo 4").cmd).toBe("checkin");
  });

  it("todo junto, con tildes y la nota al final tal cual", () => {
    expect(parseCheckin("Ánimo 4 energía 3 estrés 2 sueño 7:30 peso 82,4 nota Dormí Poco", TODAY)).toEqual({
      date: TODAY,
      fields: { mood: 4, energy: 3, stress: 2, sleepMin: 450, weightG: 82400 },
      note: "Dormí Poco",
    });
  });

  it("4 3 2 es ánimo, energía y estrés; ayer adelante va a ayer", () => {
    expect(parseCheckin("4 3 2", TODAY)).toEqual({ date: TODAY, fields: { mood: 4, energy: 3, stress: 2 }, note: null });
    expect(parseCheckin("ayer animo bien", TODAY)).toEqual({ date: "2026-10-18", fields: { mood: 4 }, note: null });
  });

  it("palabras de las escalas y separadores", () => {
    expect(parseCheckin("animo: muy bien, energia a full, estres nada", TODAY)).toMatchObject({ fields: { mood: 5, energy: 5, stress: 1 } });
    expect(parseCheckin("animo 4/5", TODAY)).toMatchObject({ fields: { mood: 4 } });
  });

  it("el sueño en varias formas", () => {
    expect(sleepOf("7:30")).toBe(450);
    expect(sleepOf("7h30")).toBe(450);
    expect(sleepOf("7 h 30")).toBe(450);
    expect(sleepOf("7.30")).toBe(450);
    expect(sleepOf("7,5")).toBe(450);
    expect(sleepOf("8")).toBe(480);
    expect(sleepOf("8 horas")).toBe(480);
    expect(sleepOf("450 min")).toBe(450);
    expect(sleepOf("7:75")).toBeNull();
    expect(sleepOf("20")).toBeNull();
  });

  it("peso con kg y valores fuera de rango", () => {
    expect(parseCheckin("peso 82.4kg", TODAY)).toMatchObject({ fields: { weightG: 82400 } });
    expect(parseCheckin("animo 7", TODAY)).toHaveProperty("error");
    expect(parseCheckin("peso 900", TODAY)).toHaveProperty("error");
    expect(parseCheckin("hola que tal", TODAY)).toHaveProperty("error");
  });

  it("sin nada (o solo ayer) muestra cómo va", () => {
    expect(parseCheckin("", TODAY)).toEqual({ show: TODAY });
    expect(parseCheckin("ayer", TODAY)).toEqual({ show: "2026-10-18" });
  });

  it("solo la nota", () => {
    expect(parseCheckin("nota me dolió la cabeza", TODAY)).toEqual({ date: TODAY, fields: {}, note: "me dolió la cabeza" });
  });
});

import { isSkipMessage } from "@/lib/bot/parse";

describe("isSkipMessage (NO adelante)", () => {
  it("NO en mayúsculas al principio: no se anota", () => {
    for (const t of ["NO", "NO esto es solo para mí", "NO: probando", "NO, nada", "  NO\nalgo"]) expect(isSkipMessage(t)).toBe(true);
  });
  it("un no normal o una palabra que empieza con NO sigue yendo a Notas", () => {
    for (const t of ["no sé si comprar esto", "No me olvido", "NOTA importante", "NOVEDAD", "nota algo", "", null]) expect(isSkipMessage(t)).toBe(false);
  });
});

describe("tareas con fecha escrita, prioridad y categoría razonada", () => {
  it("entiende '3 noviembre', '3 de noviembre' y 'el 3 de nov de 2027'", () => {
    expect(parseTask("Story HM 3 noviembre", "2026-11-03")).toEqual({ title: "Story HM", deadline: "2026-11-03" });
    expect(parseTask("pagar el 3 de noviembre", "2026-11-03")).toEqual({ title: "Pagar", deadline: "2026-11-03" });
    expect(parseTask("pagar 3 de nov de 2027", "2026-11-03")).toEqual({ title: "Pagar", deadline: "2027-11-03" });
    // Ya pasó este año: el del año que viene.
    expect(parseTask("renovar 2 de marzo", "2026-11-03")).toEqual({ title: "Renovar", deadline: "2027-03-02" });
  });
  it("saca la prioridad de cualquier lado", () => {
    expect(parseTask("Story HM 3 noviembre prioridad 3", "2026-11-03")).toEqual({ title: "Story HM", deadline: "2026-11-03", priority: 3 });
    expect(parseTask("prioridad alta llamar al banco viernes", "2026-11-03")).toEqual({ title: "Llamar al banco", deadline: "2026-11-06", priority: 3 });
    expect(parseTask("llamar p2", "2026-11-03")).toEqual({ title: "Llamar", deadline: null, priority: 2 });
    expect(parseTask("entregar informe urgente", "2026-11-03")).toEqual({ title: "Entregar informe", deadline: null, priority: 4 });
    expect(parseTask("capítulo 3 del libro", "2026-11-03")).toEqual({ title: "Capítulo 3 del libro", deadline: null });
  });
  it("razona la categoría por lo ya clasificado o por el nombre", () => {
    const cats = [{ id: "t", name: "Trabajo" }, { id: "c", name: "Casa" }, { id: "n", name: "Nuevos Ingresos" }];
    const history = [
      { title: "HM reunión", categoryId: "t" },
      { title: "Posteos HM", categoryId: "t" },
      { title: "Limpiar casa", categoryId: "c" },
    ];
    expect(guessCategory("Story HM", cats, history)).toEqual({ categoryId: "t", title: "Story HM" });
    expect(guessCategory("Story nueva", cats, history)).toEqual({ categoryId: null, title: "Story nueva" });
    expect(guessCategory("Pintar la pieza casa", cats, history)).toEqual({ categoryId: "c", title: "Pintar la pieza" });
    expect(guessCategory("#trabajo mandar mail", cats, history)).toEqual({ categoryId: "t", title: "mandar mail" });
    expect(guessCategory("Vender discos nuevos ingresos", cats, history)).toEqual({ categoryId: "n", title: "Vender discos" });
  });
});

describe("responder a un mensaje con un comando", () => {
  it("arma el texto de la nota citada", () => {
    expect(quotedNoteText({ title: null, body: "Llamar a Juan por lo del local", url: null })).toEqual({
      full: "Llamar a Juan por lo del local",
      title: "Llamar a Juan por lo del local",
    });
    const link = quotedNoteText({ title: "Curso de mezcla", body: "para ver", url: "https://x.com/c" });
    expect(link.full).toBe("Curso de mezcla\npara ver\nhttps://x.com/c");
    expect(link.title).toBe("Curso de mezcla");
    expect(quotedNoteText({ title: null, body: "Primer renglón\nsegundo", url: null }).title).toBe("Primer renglón");
    expect(quotedNoteText({ title: null, body: "a".repeat(200), url: null }).title.length).toBe(120);
  });
  it("borrar o NO saca la nota; un no en minúsculas no", () => {
    expect(isDeleteReply("borrar")).toBe(true);
    expect(isDeleteReply("Borralo.")).toBe(true);
    expect(isDeleteReply("NO")).toBe(true);
    expect(isDeleteReply("no")).toBe(false);
    expect(isDeleteReply("No")).toBe(false);
    expect(isDeleteReply("borrar esto")).toBe(true);
    expect(isDeleteReply("Borrá")).toBe(true);
    expect(isDeleteReply("eliminar eso!")).toBe(true);
    expect(isDeleteReply("sacalo de notas")).toBe(true);
    expect(isDeleteReply("borrar el viernes la reunión")).toBe(false);
    expect(isDeleteReply("borrador del mail")).toBe(false);
  });
});

describe("hoy y ayuda solo solos", () => {
  it("un texto que empieza con Hoy no es el resumen", () => {
    expect(parseCommand("hoy").cmd).toBe("hoy");
    expect(parseCommand("Hoy me di cuenta de algo").cmd).toBe(null);
    expect(parseCommand("ayuda").cmd).toBe("ayuda");
    expect(parseCommand("ayuda con la mudanza el sábado").cmd).toBe(null);
  });
});
