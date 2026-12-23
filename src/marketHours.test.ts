import { expect, it } from "vitest";
import { isMarketOpen } from "./marketHours";

const open = (iso: string) => isMarketOpen(new Date(iso));

it("follows New York time through daylight saving", () => {
  expect(open("2026-07-07T13:29:00Z")).toBe(false);
  expect(open("2026-07-07T13:30:00Z")).toBe(true);
  expect(open("2026-01-06T14:29:00Z")).toBe(false);
  expect(open("2026-01-06T20:59:00Z")).toBe(true);
  expect(open("2026-01-06T21:00:00Z")).toBe(false);
});

it("is closed at weekends", () => {
  expect(open("2026-12-19T16:00:00Z")).toBe(false);
});

// From the exchange's published 2026 and 2027 calendars
it.each([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
])("is closed on the %s holiday", (date) => {
  expect(open(`${date}T17:00:00Z`)).toBe(false);
});

it("closes at 1 PM on Christmas Eve and the day after Thanksgiving", () => {
  expect(open("2026-12-24T17:59:00Z")).toBe(true);
  expect(open("2026-12-24T18:00:00Z")).toBe(false);
  expect(open("2026-11-27T18:30:00Z")).toBe(false);
});

it("trades on the Friday before a Saturday New Year", () => {
  expect(open("2027-12-31T17:00:00Z")).toBe(true);
});
