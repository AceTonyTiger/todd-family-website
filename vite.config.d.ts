declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
declare module 'node:path' {
  export function resolve(...paths: string[]): string;
}
declare const process: {
  env: Record<string, string | undefined>;
};
