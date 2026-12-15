import { extractToken, initToken, withToken } from "./token";

describe("extractToken", () => {
  it("reads the token from a #token= fragment", () => {
    expect(extractToken("#token=abc123")).toBe("abc123");
  });
  it("finds the token among other fragment parameters", () => {
    expect(extractToken("#foo=1&token=x%2By&bar=2")).toBe("x+y");
  });
  it("returns null when there is no token", () => {
    expect(extractToken("")).toBeNull();
    expect(extractToken("#")).toBeNull();
    expect(extractToken("#tokens=nope")).toBeNull();
    expect(extractToken("#token=")).toBeNull();
  });
});

describe("initToken", () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("stores the token from the URL and strips the fragment", () => {
    window.history.replaceState(null, "", "/?x=1#token=secret");
    expect(initToken()).toBe("secret");
    expect(sessionStorage.getItem("fundus.token")).toBe("secret");
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?x=1");
  });

  it("falls back to the stored token after a reload", () => {
    sessionStorage.setItem("fundus.token", "kept");
    expect(initToken()).toBe("kept");
  });

  it("prefers a fresh token in the URL over a stored one", () => {
    sessionStorage.setItem("fundus.token", "old");
    window.history.replaceState(null, "", "/#token=new");
    expect(initToken()).toBe("new");
    expect(sessionStorage.getItem("fundus.token")).toBe("new");
  });

  it("returns null when there is no token anywhere", () => {
    expect(initToken()).toBeNull();
  });
});

describe("withToken", () => {
  it("appends the token as a query parameter", () => {
    expect(withToken("/api/documents/3/file", "t k")).toBe("/api/documents/3/file?token=t%20k");
    expect(withToken("/x?a=1", "t")).toBe("/x?a=1&token=t");
  });
});
