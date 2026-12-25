// Contact labels in German, French, Spanish, Italian and Portuguese.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["+1 (510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [],
});

function answers(...labels: string[]): string[] {
  document.body.innerHTML = `<form>${labels.map((l, i) => `<label for="q${i}">${l}</label><input id="q${i}" type="text">`).join("")}</form>`;
  return compileFillPlan(extractFormGraph(document), vault, "example.com").slots.map((s) => (s.action === "fill" ? s.chosen!.value : s.action));
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const ADDRESS = "2400 Durant Ave, Berkeley, CA, 94704";
const PHONE = "+1 (510) 555-0134";

describe("contact labels in other languages", () => {
  it.each([
    ["ADRESSE *", ADDRESS], ["Votre adresse", ADDRESS], ["Anschrift", ADDRESS], ["Domicilio *", ADDRESS], ["Indirizzo", ADDRESS], ["Endereço *", ADDRESS], ["Dirección", ADDRESS],
    ["Telefon", PHONE], ["Telefonnummer *", PHONE], ["Deine Telefonnummer *", PHONE], ["Telefone Fixo 1", PHONE], ["Handynummer", PHONE], ["Cellulare", PHONE],
    ["Wohnort *", "Berkeley"], ["Cidade *", "Berkeley"], ["Città", "Berkeley"], ["citta", "Berkeley"], ["Città di residenza", "Berkeley"], ["Cidade atual", "Berkeley"], ["Cidade onde mora", "Berkeley"], ["Cidade onde você reside", "Berkeley"], ["Handy *", PHONE], ["Handy-Nr.", PHONE],
    ["Cep", "94704"], ["CAP", "94704"], ["PLZ", "94704"],
    ["Mail *", "alex.rivera@example.com"], ["Adresse mail", "alex.rivera@example.com"], ["E-Mail-Adresse", "alex.rivera@example.com"],
    ["Nom *", "Alex Rivera"], ["Quel est ton nom ?", "Alex Rivera"],
  ])("fills %j", (label, want) => {
    expect(answers(label)).toEqual([want]);
  });

  it("does not put the home city in an unlabelled box named for a school's city", () => {
    document.body.innerHTML = `<form><input type="text" name="citta" id="citta"><input type="text" name="citta-dip" id="citta-dip"><input type="text" name="citta-univ" id="citta-univ"></form>`;
    const { slots } = compileFillPlan(extractFormGraph(document), vault, "example.com");
    expect(slots.map((s) => (s.action === "fill" ? s.chosen!.value : s.action))).toEqual(["Berkeley", "need_you", "need_you"]);
  });

  it.each([["NOM *", "PRENOM *"], ["Name", "Vorname"]])("reads %j beside %j as the surname", (family, given) => {
    expect(answers(family, given)).toEqual(["Rivera", "Alex"]);
  });

  it("reads Nome beside Cognome as the first name", () => {
    expect(answers("Nome", "Cognome")).toEqual(["Alex", "Rivera"]);
  });

  it.each([
    "Firmenadresse", "Name des Unternehmens", "Nom du poste", "Capacity", "Cittadinanza", "Telefon des Arbeitgebers", "Adresse de l'entreprise", "Cidade natal", "Wohnort der Eltern", "Nom de l'école", "Indirizzo di studio",
    "Rue", "CAP of table",
    "Cidade onde deseja trabalhar", "Cidade onde gostaria de trabalhar", "Cidade onde estudou", "Cidade onde nasceu", "Cidade onde fica a vaga", "Cidade e estado onde você nasceu", "País onde deseja trabalhar",
    "How handy are you with tools?", "Are you handy?", "Handy with tools?", "Handy skills", "Do you have handy skills?",
  ])("leaves %j", (label) => {
    expect(["need_you", "leave"]).toContain(answers(label)[0]);
  });
});

it("does not take Mexico's full name for the United States", () => {
  const pick = (...countries: string[]): string => {
    document.body.innerHTML = `<form><label for="c">País</label><select id="c"><option value="">-</option>${countries.map((c) => `<option>${c}</option>`).join("")}</select></form>`;
    const slot = compileFillPlan(extractFormGraph(document), vault, "example.com").slots[0]!;
    return slot.action === "fill" ? slot.chosen!.value : slot.action;
  };
  expect(pick("México", "Estados Unidos Mexicanos", "Canadá")).toBe("need_you");
  expect(pick("Estados Unidos Mexicanos", "Estados Unidos de América")).toBe("Estados Unidos de América");
});
