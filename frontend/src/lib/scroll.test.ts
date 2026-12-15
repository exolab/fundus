import { isNearBottom } from "./scroll";

describe("isNearBottom", () => {
  it("is true at or close to the end of the thread", () => {
    expect(isNearBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
    expect(isNearBottom({ scrollTop: 540, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
  });
  it("is false when the user scrolled up to read", () => {
    expect(isNearBottom({ scrollTop: 300, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
  });
  it("is true when everything fits", () => {
    expect(isNearBottom({ scrollTop: 0, clientHeight: 800, scrollHeight: 500 })).toBe(true);
  });
});
