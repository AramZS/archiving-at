import { describe, expect, it } from "vitest";
import { START_URL_MAX_LENGTH, validateStartUrl } from "./startUrl";

function urlOfLength(n: number): string {
  const prefix = "https://example.com/";
  return prefix + "a".repeat(n - prefix.length);
}

describe("validateStartUrl", () => {
  it("accepts an https URL", () => {
    expect(validateStartUrl("https://example.com/page")).toEqual({
      ok: true,
      url: "https://example.com/page",
    });
  });

  it("accepts an http URL", () => {
    expect(validateStartUrl("http://example.com/")).toEqual({
      ok: true,
      url: "http://example.com/",
    });
  });

  it("trims surrounding whitespace before returning the URL", () => {
    expect(validateStartUrl("  https://example.com/  ")).toEqual({
      ok: true,
      url: "https://example.com/",
    });
  });

  it("rejects an empty string", () => {
    expect(validateStartUrl("")).toEqual({ ok: false, reason: "empty" });
  });

  it("rejects a whitespace-only string", () => {
    expect(validateStartUrl(" \t\n ")).toEqual({ ok: false, reason: "empty" });
  });

  it("accepts a URL of exactly 2048 characters", () => {
    expect(START_URL_MAX_LENGTH).toBe(2048);
    const url = urlOfLength(2048);
    expect(url).toHaveLength(2048);
    expect(validateStartUrl(url)).toEqual({ ok: true, url });
  });

  it("rejects a URL of 2049 characters as too long", () => {
    const url = urlOfLength(2049);
    expect(url).toHaveLength(2049);
    expect(validateStartUrl(url)).toEqual({ ok: false, reason: "too-long" });
  });

  it("rejects a javascript: URL by scheme", () => {
    expect(validateStartUrl("javascript:alert(1)")).toEqual({
      ok: false,
      reason: "scheme",
    });
  });

  it("rejects an ftp: URL by scheme", () => {
    expect(validateStartUrl("ftp://example.com/file")).toEqual({
      ok: false,
      reason: "scheme",
    });
  });

  it("rejects an unparseable string as invalid", () => {
    expect(validateStartUrl("not a url")).toEqual({ ok: false, reason: "invalid" });
  });
});
