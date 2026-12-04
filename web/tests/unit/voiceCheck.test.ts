import { describe, expect, it } from "vitest";
import { importantFragments } from "../../src/lib/voiceCheck";

const texts = (s: string) => importantFragments(s).map((f) => f.text);

describe("fragments to check after dictation", () => {
  it("finds spoken amounts, hours and multiples with their units, unchanged", () => {
    expect(texts("Мереке күні сегіз сағат жұмыс істедім, сағаттық ставкам екі мың теңге.")).toEqual(["сегіз сағат", "екі мың теңге"]);
    expect(texts("Бір жарым еседен кем емес пе")).toEqual(["Бір жарым еседен"]);
    expect(texts("он бесінші наурызда және жиырмасыншы күні")).toEqual(["он бесінші наурызда", "жиырмасыншы күні"]);
    expect(texts("наурыздың сегізі мереке")).toEqual(["наурыздың сегізі"]);
  });

  it("finds digits, dates and decimal numbers as typed by the recogniser", () => {
    expect(texts("8 сағат, 2 000 ₸ және 1,5 есе")).toEqual(["8 сағат", "2 000 ₸", "1,5 есе"]);
    expect(texts("15.03.2026 бастап 109-бап")).toEqual(["15.03.2026", "109-бап"]);
  });

  it("keeps offsets in the original string", () => {
    const text = "Мен сегіз сағат істедім";
    const [f] = importantFragments(text);
    expect(text.slice(f!.from, f!.to)).toBe("сегіз сағат");
  });

  it("does not stop at a unit or a date word without a number", () => {
    expect(texts("Мереке күні жұмыс істедім. Демалыс күнін ала аламын ба? Наурыз мейрамы.")).toEqual([]);
  });

  it("does not take ordinary words that start like a number word", () => {
    expect(texts("Оның айтуынша онда бірге бардық, бірақ бірден алтын бесік оны білмеді")).toEqual([]);
  });

  it("does not join numbers across punctuation", () => {
    expect(texts("екі, үш")).toEqual(["екі", "үш"]);
  });
});
