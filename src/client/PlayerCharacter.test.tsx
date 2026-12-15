import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CharacterPicker } from "./PlayerCharacter";
import { playerPortraits } from "./playerSkins";

describe("character picker", () => {
  it("highlights only the selected character in the grid", () => {
    const markup = renderToStaticMarkup(
      <CharacterPicker selected="dark-oracle-3" disabled={false} onSelect={() => {}} />,
    );
    const buttons = [...markup.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
      ([button]) => button,
    );
    expect(buttons).toHaveLength(10);
    const selected = buttons.filter((button) => button.includes('aria-pressed="true"'));
    expect(selected).toHaveLength(1);
    expect(selected[0]).toContain("Dark Oracle 3");
    expect(selected[0]).toContain("border-red-500");
    expect(selected[0]).toContain(`src="${playerPortraits["dark-oracle-3"]}"`);
    expect(markup).toContain("grid-cols-5");
  });

  it("disables the selection controls when the connection is unavailable", () => {
    const markup = renderToStaticMarkup(
      <CharacterPicker selected="seer-1" disabled onSelect={() => {}} />,
    );
    expect(markup).toContain('<fieldset disabled=""');
    expect(markup).toContain('aria-pressed="true"');
  });
});
