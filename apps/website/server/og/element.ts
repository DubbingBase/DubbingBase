/** A minimal element tree in the shape satori renders (the same shape React elements have). */
export type OgStyle = Record<string, string | number>;

export type OgChild = OgElement | string | number | false | null | undefined | OgChild[];

export interface OgElement {
  type: string;
  key: null;
  props: {
    style?: OgStyle;
    children?: OgChild;
    src?: string;
    width?: number;
    height?: number;
  };
}

/** A `div` with satori's required `display: flex`, so templates only state what differs. */
export function box(style: OgStyle, children?: OgChild): OgElement {
  return { type: "div", key: null, props: { style: { display: "flex", ...style }, children } };
}

/** Text goes in its own `div` too: satori lays out every text node inside a flex box. */
export function text(style: OgStyle, content: string): OgElement {
  return {
    type: "div",
    key: null,
    props: { style: { display: "flex", ...style }, children: content },
  };
}

export function image(src: string, width: number, height: number, style: OgStyle): OgElement {
  return { type: "img", key: null, props: { src, width, height, style } };
}
