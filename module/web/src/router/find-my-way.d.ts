import 'find-my-way/index.d.ts';

declare module 'find-my-way' {
  interface Instance<V extends HTTPVersion> {
    find(method: 'QUERY' | HTTPMethod, path: string, constraints?: { [key: string]: any }): FindResult<V> | null;
    on(method: 'QUERY' | HTTPMethod, path: string, handler: Handler<V>): void;
  }
}
