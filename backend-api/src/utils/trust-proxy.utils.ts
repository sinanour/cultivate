/**
 * Reads Express's `trust proxy` setting from an environment value.
 * Default: one hop, the nginx container in front of the API.
 * Accepts a hop count, "true"/"false", or a comma-separated list of trusted addresses or subnets.
 */
export function parseTrustProxy(value: string | undefined): number | boolean | string[] {
    const text = value?.trim();
    if (!text) return 1;
    if (/^\d+$/.test(text)) return Number(text);
    if (text.toLowerCase() === 'true') return true;
    if (text.toLowerCase() === 'false') return false;
    return text.split(',').map((part) => part.trim()).filter(Boolean);
}
