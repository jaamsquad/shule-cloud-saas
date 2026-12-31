/**
 * Baileys 7 is ESM-only while this backend still emits CommonJS. Keep the
 * native dynamic import intact instead of letting TypeScript rewrite it to
 * require(), which Node cannot use for the ESM package.
 */
type BaileysModule = typeof import('@whiskeysockets/baileys');

const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<BaileysModule>;
let modulePromise: Promise<BaileysModule> | null = null;

export function loadBaileys(): Promise<BaileysModule> {
    if (!modulePromise) modulePromise = importEsm('@whiskeysockets/baileys');
    return modulePromise;
}
