import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SidebarAction, SidebarActionHost } from "../src/components/SidebarAction.tsx";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("SidebarAction", () => {
  test("a route the action doesn't apply to renders nothing", () => {
    expect(html(<SidebarAction route="http://x" label="X" action="pin" />)).toBe("");
    expect(html(<SidebarAction route="views/x" label="X" action="compose" />)).toBe("");
    expect(html(<SidebarAction route="areas" label="Areas" action="compose" />)).toBe("");
  });

  test("a menu item without a host renders nothing instead of a dead item", () => {
    expect(html(<SidebarAction route="areas/car" label="Car" action="promote" menu />)).toBe("");
  });

  test("the toolbar buttons say what they do", () => {
    const customize = html(<SidebarAction route="views" label="Views" action="customize" />);
    expect(customize).toContain("Customize sidebar");
    expect(customize).toContain('data-sidebar-action="customize"');
    const compose = html(<SidebarAction route="areas/car/costs" label="Car: Costs" action="compose" />);
    expect(compose).toContain("Compose this tab");
    expect(compose).not.toContain("Customize sidebar");
  });
});

describe("SidebarActionHost", () => {
  test("renders the page and no dialog until a menu item asks for one", () => {
    const out = html(
      <SidebarActionHost route="areas/car">
        <p>page</p>
      </SidebarActionHost>,
    );
    expect(out).toBe("<p>page</p>");
  });
});
