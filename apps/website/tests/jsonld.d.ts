// `jsonld` ships no types; this declares the one function the structured-data tests use.
declare module "jsonld" {
  interface RemoteDocument {
    contextUrl: string | null;
    documentUrl: string;
    document: unknown;
  }

  interface ExpandOptions {
    safe?: boolean;
    documentLoader?: (url: string) => Promise<RemoteDocument>;
  }

  const jsonld: {
    expand(input: unknown, options?: ExpandOptions): Promise<unknown[]>;
  };

  export default jsonld;
}
