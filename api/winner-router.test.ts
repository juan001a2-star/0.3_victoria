import { describe, expect, it } from "vitest";
import { calculatePlayPrize } from "./winner-router";
function runPrize(type: string, number: string, gameResults: any = {}) {
  const config = {
    playType: type,
    firstPrizeMultiplier: 10,
    secondPrizeMultiplier: 5,
    thirdPrizeMultiplier: 2,
    paleFirstSecondMultiplier: 20,
    paleFirstThirdMultiplier: 15,
    paleSecondThirdMultiplier: 10,
    fixedMultiplier: 30,
  };
  const play = { type, number, amount: "1" };
  return calculatePlayPrize(
    play as any,
    [config] as any,
    ["456", "89", "67"],
    { pick3Number: "456", pick4Number: "8967", ...gameResults },
  );
}
describe("Victoria - cálculo de premios Pick3 y Pick4", () => {
  it("Directo gana con la terminación 56 del primer premio 456", () => {
    expect(runPrize("directo", "56").prize).toBe(10);
  });
  it("Palé gana con 56+89", () => {
    expect(runPrize("pale", "56+89").prize).toBe(20);
  });
  it("Tripleta gana con 56+89+67", () => {
    expect(runPrize("tripleta", "56+89+67").prize).toBe(30);
  });
  it("3 Cifras gana con Pick3 exacto 456", () => {
    expect(runPrize("terna", "456").prize).toBe(30);
  });
  it("3 Cifras no gana con un Pick3 diferente", () => {
    expect(runPrize("terna", "457").prize).toBe(0);
  });
  it("4 Cifras gana con Pick4 8967 en el orden exacto", () => {
    expect(runPrize("cuatrena", "8967").prize).toBe(30);
  });
  it("4 Cifras no gana si cambia el orden", () => {
    expect(runPrize("cuatrena", "8976").prize).toBe(0);
  });
});