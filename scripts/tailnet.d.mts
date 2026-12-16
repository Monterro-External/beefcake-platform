// Types for scripts/tailnet.mjs, which runs as plain JavaScript under node.
export declare const SERVED: { name: string; port: number; local: number; target: string }[];
export declare const tailnetHost: () => string | null;
export declare const servedPorts: () => Set<number>;
export declare const tailnetUrl: (localUrl: string | undefined, host?: string | null, ports?: Set<number>) => string | null;
export declare const hostFromStatus: (json: string) => string | null;
export declare const portsFromServeStatus: (json: string) => Set<number>;
