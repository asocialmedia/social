import { expect, mock, test } from "bun:test";

// Use the installed SVG middleware and its selector adapter without loading a native renderer.
mock.module("react-native-svg", () => ({ camelCase: (name: string) => name }));

test("SVG CSS keeps class, child and attribute selectors scoped to the intended element", async () => {
  const middleware = "react-native-svg/lib/commonjs/css/css.js";
  const { inlineStyles } = await import(middleware);
  interface Element {
    tag: string;
    parent?: Element;
    props: Record<string, unknown>;
    children: (Element | string)[];
  }
  const svg: Element = { tag: "svg", props: {}, children: [] };
  const icon: Element = {
    tag: "rect",
    parent: svg,
    props: { role: "img", class: "icon" },
    children: [],
  };
  const sibling: Element = {
    tag: "rect",
    parent: svg,
    props: {},
    children: [],
  };
  svg.children.push(
    {
      tag: "style",
      props: {},
      parent: svg,
      children: ["svg > rect[role=img] { fill:red } .icon { stroke:blue }"],
    },
    icon,
    sibling
  );
  inlineStyles(svg);
  expect(icon.props.style).toEqual({ fill: "red", stroke: "blue" });
  expect(sibling.props.style).toBeUndefined();
});
