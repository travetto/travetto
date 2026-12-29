export async function main(): Promise<void> {
  const { main: altMain } = await import('./output.ts');
  const { Registry } = await import('@travetto/runtime');
  await Registry.init();
  return altMain();
}
