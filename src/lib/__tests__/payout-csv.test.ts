import { describe, expect, it } from "vitest";
import {
  generatePayoutCSV,
  normalizePayoutPhone,
} from "@/lib/payroll/payout-csv";

describe("normalizePayoutPhone", () => {
  it("normalizes Liberian national mobiles", () => {
    expect(normalizePayoutPhone("0775123456")).toBe("+231775123456");
    expect(normalizePayoutPhone("+231 88 512 3456")).toBe("+231885123456");
  });

  it("rejects empty / garbage", () => {
    expect(normalizePayoutPhone("")).toBeNull();
    expect(normalizePayoutPhone("123")).toBeNull();
    expect(normalizePayoutPhone("not-a-phone")).toBeNull();
  });
});

describe("generatePayoutCSV", () => {
  const lines = [
    {
      employeeNumber: "E1",
      fullName: "Ada MoMo",
      paymentMethod: "mtn_momo",
      momoNumber: "0775123456",
      netPay: 100.5,
      currency: "LRD",
    },
    {
      employeeNumber: "E2",
      fullName: "Bank Only",
      paymentMethod: "bank_transfer",
      momoNumber: "0775123456",
      netPay: 200,
      currency: "LRD",
    },
    {
      employeeNumber: "E3",
      fullName: "Orange",
      paymentMethod: "orange_money",
      momoNumber: "0885123456",
      netPay: 50,
      currency: "USD",
    },
    {
      employeeNumber: "E4",
      fullName: "Bad Phone",
      paymentMethod: "mtn_momo",
      momoNumber: "12",
      netPay: 10,
      currency: "LRD",
    },
  ];

  it("includes only the requested provider with valid phones", () => {
    const result = generatePayoutCSV("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "mtn_momo", lines);
    expect(result.included.map((r) => r.employeeNumber)).toEqual(["E1"]);
    expect(result.excluded).toEqual(
      expect.arrayContaining([
        { employeeNumber: "E2", reason: "bank_or_cash" },
        { employeeNumber: "E3", reason: "wrong_provider" },
        { employeeNumber: "E4", reason: "invalid_phone" },
      ]),
    );
    expect(result.csv).toContain("Recipient Phone Number,Amount,Currency,Reference");
    expect(result.csv).toContain("+231775123456,100.50,LRD,");
    expect(result.csv).not.toContain("E3");
  });
});
