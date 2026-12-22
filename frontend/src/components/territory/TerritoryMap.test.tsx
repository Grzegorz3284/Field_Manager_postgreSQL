import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TerritoryMap } from "./TerritoryMap";

const image = "/api/v1/public/territories/x/map?v=1";
const link = "https://mapy.cz/s/abc";
const show = (mapImageUrl: string | null, mapUrl: string | null) =>
  render(<TerritoryMap number="Z001/4" mapImageUrl={mapImageUrl} mapUrl={mapUrl} empty={<p>brak</p>} />);

afterEach(cleanup);

describe("TerritoryMap", () => {
  it("plik graficzny ma pierwszeństwo przed linkiem", () => {
    show(image, link);
    expect(screen.getByRole("img", { name: "Mapa terenu Z001/4" })).toHaveAttribute("src", image);
    expect(screen.queryByTitle("Mapa terenu Z001/4")).toBeNull();
  });
  it("bez pliku pokazuje link, bez linku tekst zastępczy", () => {
    const { unmount } = show(null, link);
    expect(screen.getByTitle("Mapa terenu Z001/4")).toHaveAttribute("src", link);
    unmount();
    show(null, null);
    expect(screen.getByText("brak")).toBeInTheDocument();
  });
  it("gdy obraz się nie wczyta, przechodzi na link", () => {
    show(image, link);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByTitle("Mapa terenu Z001/4")).toHaveAttribute("src", link);
  });
});
