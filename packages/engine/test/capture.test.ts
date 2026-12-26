import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationKey, captureSubmission, compileFillPlan, createEmptyVault, extractFormGraph, isAccountOrCheckout, isApplicantSystem } from "../src/index";

const key = (path: string): string => applicationKey(`https://careers.example.com${path}`);

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("applicationKey", () => {
  it.each([
    ["/job/1/apply/info", "/job/1/apply/questions"],
    ["/job/1", "/job/1/apply"],
    ["/job/1/step-1", "/job/1/step-2"],
    ["/job/1/step/1", "/job/1/step/2"],
    ["/job/1/personal-information", "/job/1/review"],
    ["/apply?pid=1&step=1", "/apply?step=2&pid=1"],
    ["/apply?pid=1&page=questions", "/apply?pid=1&utm_source=x"],
    ["/app#/job/1/info", "/app#/job/1/review"],
  ])("keeps one key across the steps %s and %s", (a, b) => {
    expect(key(a)).toBe(key(b));
  });

  it.each([
    ["/apply?pid=1", "/apply?pid=2"],
    ["/apply/1", "/apply/2"],
    ["/apply?ref=100", "/apply?ref=200"],
    ["/apply?page=nurse-boston", "/apply?page=nurse-austin"],
    ["/apply?page=1042", "/apply?page=1043"],
    ["/app#/job/1", "/app#/job/2"],
    ["/apply/designer", "/apply/engineer"],
    ["/apply", "/contact"],
  ])("tells the jobs %s and %s apart", (a, b) => {
    expect(key(a)).not.toBe(key(b));
  });
});

describe("isAccountOrCheckout", () => {
  const other = (html: string, path = "/apply", title = "Engineer at Acme"): boolean => {
    document.body.innerHTML = html;
    return isAccountOrCheckout(document, `https://careers.example.com${path}`, title);
  };

  it("spots sign-in, sign-up and checkout forms", () => {
    expect(other(`<input name="email">`)).toBe(false);
    expect(other(`<input name="email"><input type="password">`)).toBe(true);
    expect(other(`<input autocomplete="username">`)).toBe(true);
    expect(other(`<input name="email">`, "/checkout")).toBe(true);
    expect(other(`<input name="email">`, "/store", "Checkout - Acme")).toBe(true);
    expect(other(`<input autocomplete="billing cc-number">`)).toBe(true);
  });

  it("leaves alone jobs at a company or team named like a checkout page", () => {
    const at = (url: string, html = `<input name="email">`): boolean => {
      document.body.innerHTML = html;
      return isAccountOrCheckout(document, url, "Checkout - Acme");
    };
    expect(at("https://jobs.lever.co/checkout/1/apply")).toBe(false);
    expect(at("https://careers.example.com/jobs/payments/123")).toBe(false);
    expect(at("https://example.com/payments/123", `<label>CV <input type="file"></label>`)).toBe(false);
    expect(at("https://print.example.com/checkout", `<label>Photo <input type="file"></label>`)).toBe(true);
    expect(at("https://example.com/jobs/payments/1", `<input autocomplete="cc-number">`)).toBe(true);
  });

  it("saves an application that also makes an account, without the password", () => {
    const html = `<form><label>Email <input name="email" value="alex@example.com"></label><label>Password <input type="password" name="pw" value="hunter2-secret"></label><label>Resume <input type="file" name="resume"></label></form>`;
    expect(other(html)).toBe(false);
    const plan = compileFillPlan(extractFormGraph(document), createEmptyVault(), "careers.example.com");
    const saved = captureSubmission(document, plan, "https://careers.example.com/apply", "Engineer at Acme", "a1");
    expect(JSON.stringify(saved)).toContain("alex@example.com");
    expect(JSON.stringify(saved)).not.toContain("hunter2-secret");
  });

  it("leaves alone a job called Checkout Clerk next to a hidden sign-in box", () => {
    expect(other(`<input name="email"><div style="display:none"><input type="password"></div>`, "/jobs/2", "Checkout Clerk at Acme")).toBe(false);
  });
});

it("leaves search words out of the saved answers", () => {
  document.body.innerHTML = `<label>Email <input value="alex@example.com"></label><label>Search jobs <input name="q" value="nurse"></label>`;
  const plan = compileFillPlan(extractFormGraph(document), createEmptyVault("2026-12-01T00:00:00Z"), "careers.example.com");
  const saved = captureSubmission(document, plan, "https://careers.example.com/apply", "Engineer", "a1");
  expect(saved?.answers.map((a) => a.answer)).toEqual(["alex@example.com"]);
});

it("keeps a name that a page made endless out of a saved application", () => {
  document.body.innerHTML = `<label>Email <input value="alex@example.com"></label><input name="school website ${"x".repeat(5000)}" value="ucb.example.edu">`;
  const plan = compileFillPlan(extractFormGraph(document), createEmptyVault("2026-12-01T00:00:00Z"), "careers.example.com");
  const saved = captureSubmission(document, plan, "https://careers.example.com/apply", "Engineer", "a1");
  expect(saved?.answers.map((a) => a.answer)).toEqual(["alex@example.com", "ucb.example.edu"]);
  expect(JSON.stringify(saved).length).toBeLessThan(1500);
});

it("tells applicant systems from general form builders", () => {
  expect(isApplicantSystem("jobs.lever.co", "generic")).toBe(true);
  expect(isApplicantSystem("careers.example.com", "greenhouse")).toBe(true);
  expect(isApplicantSystem("clinic.jotform.com", "generic")).toBe(false);
  expect(isApplicantSystem("notlever.co", "generic")).toBe(false);
});
