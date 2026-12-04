import { describe, expect, it } from "vitest";
import { formatRange, formatToHtml, parseFormat, serializeRuns, stripFormat } from "@/lib/journal-format";

describe("formato del journal", () => {
  it("lee las marcas y las saca para el extracto", () => {
    const b = "Hoy **fue** un día __largo__ y =={verde}lindo==.";
    expect(stripFormat(b)).toBe("Hoy fue un día largo y lindo.");
    expect(serializeRuns(parseFormat(b))).toBe(b);
  });
  it("el texto sin marcas no cambia", () => {
    expect(serializeRuns(parseFormat("Nada raro\nacá"))).toBe("Nada raro\nacá");
    expect(stripFormat("1 = 2, a_b")).toBe("1 = 2, a_b");
  });
  it("negrita alterna sobre lo elegido", () => {
    const b = formatRange("Hoy fue un día", 4, 7, { kind: "b" });
    expect(b).toBe("Hoy **fue** un día");
    expect(formatRange(b, 4, 7, { kind: "b" })).toBe("Hoy fue un día");
  });
  it("resaltar, cambiar de color y sacar el formato", () => {
    const b = formatRange("Hola mundo", 5, 10, { kind: "hl", color: "amarillo" });
    expect(b).toBe("Hola ==mundo==");
    const r = formatRange(b, 5, 10, { kind: "hl", color: "rosa" });
    expect(r).toBe("Hola =={rosa}mundo==");
    expect(formatRange(formatRange(r, 0, 10, { kind: "u" }), 0, 10, { kind: "clear" })).toBe("Hola mundo");
  });
  it("HTML del editor escapado, con saltos", () => {
    expect(formatToHtml("a<b\n**c**\n")).toBe("a&lt;b<br><b>c</b><br><br>");
  });
});
