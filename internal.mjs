// Sub2API core lane for Magpie. No persistence, UI, or model-provider API-key logic.
export const ID = 'sub2api';
const LOGIN_PATH = '/api/v1/auth/login', REFRESH_PATH = '/api/v1/auth/refresh', ME_PATH = '/api/v1/auth/me';
const CHECKIN_STATUS_PATH = '/api/v1/redeem/checkin/status', CHECKIN_PATH = '/api/v1/redeem/checkin';
const KEYS_PATH = '/api/v1/keys', GROUPS_PATH = '/api/v1/groups/available';
const PAYMENT_CHECKOUT_INFO_PATH = '/api/v1/payment/checkout-info', PAYMENT_CONFIG_PATH = '/api/v1/payment/config';
const PUBLIC_SETTINGS_PATH = '/api/v1/settings/public';
const NEWAPI_STATUS_PATH = '/api/status', NEWAPI_SELF_PATH = '/api/user/self';
const NEWAPI_GROUPS_PATH = '/api/user/self/groups', NEWAPI_TOKEN_PATH = '/api/token/';
const NEWAPI_PRICING_PATH = '/api/pricing', NEWAPI_CHECKIN_PATH = '/api/user/checkin';
const NEWAPI_DEFAULT_QUOTA_PER_UNIT = 500_000;
const VALID_NATIVE_PROTOCOLS = new Set(['chat', 'responses', 'anthropic', 'gemini']);
const CRED_FIELDS = ['site', 'siteType', 'userId', 'quotaPerUnit', 'email', 'username', 'password', 'accessToken', 'refreshToken', 'expiresAt'];
const DEFAULT_TIMEOUT = 10_000, CHECKIN_BUDGET = 24_000, USAGE_BUDGET = 24_000, KEYS_BUDGET = 20_000;
const GROUPS_BUDGET = 15_000, MUTATION_BUDGET = 20_000, PAYMENT_BUDGET = 10_000;
const MAX_BODY = 2 * 1024 * 1024, KEYS_PAGE_SIZE = 100, KEYS_MAX_PAGES = 10;
export const MAX_SAVED_KEYS = 32;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
export class ApiError extends Error {
  constructor(code, message, info = {}) {
    super(message); this.name = 'ApiError'; this.code = typeof code === 'string' ? code : 'api_error';
    if (Number.isInteger(info.status)) this.status = info.status;
    if (Number.isInteger(info.serverCode)) this.serverCode = info.serverCode;
    if (typeof info.reason === 'string') this.reason = info.reason;
    this.retryable = info.retryable ?? (this.code === 'network' || this.code === 'timeout' || this.status >= 500 ||
      this.status === 429 || this.reason === 'rate_limit' || this.reason === 'server_error');
  }
}
const badSite = () => { throw new ApiError('invalid_site', 'The site URL is invalid.', { reason: 'invalid_site' }); };
const badPath = () => { throw new ApiError('invalid_path', 'The request path is invalid.', { reason: 'invalid_path' }); };
const badToken = (reason = 'malformed') => { throw new ApiError('invalid_response', 'The server returned an invalid session.', { status: 200, reason }); };
export function apiBase(site) {
  return `${normalizeSite(site)}/v1`;
}

export function geminiBase(site) {
  return `${normalizeSite(site)}/v1beta`;
}

export function normalizeSite(value) {
  if (typeof value !== 'string') badSite();
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /[\u0000-\u0020\u007f\\?#]/.test(raw)) badSite();
  let parsed; try { parsed = new URL(raw); } catch { badSite(); }
  if (parsed.username || parsed.password) badSite();
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback(parsed.hostname))) badSite();
  const rest = raw.slice(raw.indexOf('://') + 3), slashAt = rest.indexOf('/');
  const authority = slashAt < 0 ? rest : rest.slice(0, slashAt), rawPath = slashAt < 0 ? '' : rest.slice(slashAt);
  if (authority.includes('@') || rawPath.includes('//') || rawPath.includes('%')) badSite();
  for (const segment of rawPath.split('/').slice(1)) if (segment === '.' || segment === '..') badSite();
  const path = (parsed.pathname === '/' ? '' : parsed.pathname).replace(/\/+$/, '');
  if (/(?:^|\/)(?:api\/)?v1$/i.test(path)) badSite();
  return parsed.origin + path;
}
function isLoopback(hostname) {
  const host = String(hostname).toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}
function safePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('//') ||
      path.length > 2048 || /[\\?#%\u0000-\u001f\u007f]/.test(path) || !/^\/[A-Za-z0-9._~\/-]*$/.test(path)) badPath();
  for (const segment of path.split('/').slice(1)) if (segment === '.' || segment === '..') badPath();
  return path;
}
function endpoint(site, path) {
  const canonical = normalizeSite(site), safe = safePath(path);
  const base = new URL(canonical), full = new URL(canonical + safe);
  const prefix = base.pathname === '/' ? '' : base.pathname;
  if (full.origin !== base.origin || full.pathname !== prefix + safe || full.search || full.hash) badPath();
  return { url: full, base, prefix };
}
function responseInScope(response, base, prefix) {
  if (!nonEmpty(response.url)) return true;
  try {
    const url = new URL(response.url);
    return url.origin === base.origin && (!prefix || url.pathname === prefix || url.pathname.startsWith(prefix + '/'));
  } catch { return false; }
}
function querySuffix(query) {
  if (query === undefined) return '';
  if (!isObject(query)) throw new ApiError('invalid_query', 'The request query is invalid.', { reason: 'invalid_query' });
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || typeof value !== 'number' ||
        !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      throw new ApiError('invalid_query', 'The request query is invalid.', { reason: 'invalid_query' });
    }
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

const HTTP_REASONS = { 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'unsupported', 405: 'unsupported', 409: 'conflict', 429: 'rate_limit' };
const httpReason = (status) => HTTP_REASONS[status] ?? (status >= 500 ? 'server_error' : undefined);
function httpMessage(status, reason) {
  if (reason === 'insufficient_balance') return 'Account balance is insufficient.';
  if (status === 401 || reason === 'credentials') return 'Authentication was rejected.';
  if (status === 403 || reason === 'forbidden') return 'Access was denied.';
  if (status === 404 || status === 405 || reason === 'unsupported') return 'The requested endpoint is not supported.';
  if (status === 409 || reason === 'already_done') return 'The request conflicts with the current account state.';
  if (status === 429 || reason === 'rate_limit') return 'Too many requests; try again later.';
  if (status >= 500 || reason === 'server_error') return 'The server returned an error.';
  return 'The server rejected the request.';
}
const SERVER_REASONS = new Map([
  ['DAILY_CHECKIN_ALREADY_DONE', 'already_done'], ['DAILY_CHECKIN_DISABLED', 'disabled'], ['DAILY_CHECKIN_ROLE_FORBIDDEN', 'forbidden'],
  ['CAPTCHA', 'captcha'], ['CAPTCHA_REQUIRED', 'captcha'], ['INVALID_CAPTCHA', 'captcha'], ['CAPTCHA_INVALID', 'captcha'], ['CAPTCHA_FAILED', 'captcha'],
  ['TWO_FACTOR_REQUIRED', 'two_factor'], ['2FA_REQUIRED', 'two_factor'], ['TOTP_REQUIRED', 'two_factor'],
  ['RATE_LIMITED', 'rate_limit'], ['RATE_LIMIT_EXCEEDED', 'rate_limit'], ['TOO_MANY_REQUESTS', 'rate_limit'], ['TOO_MANY_ATTEMPTS', 'rate_limit'],
  ['INVALID_CREDENTIALS', 'credentials'], ['INVALID_CREDENTIAL', 'credentials'], ['INVALID_PASSWORD', 'credentials'], ['UNAUTHORIZED', 'credentials'],
  ['LOGIN_FAILED', 'credentials'], ['INVALID_REFRESH_TOKEN', 'credentials'], ['REFRESH_TOKEN_INVALID', 'credentials'], ['REFRESH_TOKEN_EXPIRED', 'credentials'],
  ['TOKEN_EXPIRED', 'credentials'], ['INVALID_TOKEN', 'credentials'],
  ['ACCOUNT_DISABLED', 'disabled'], ['USER_DISABLED', 'disabled'], ['DISABLED', 'disabled'],
  ['FORBIDDEN', 'forbidden'], ['PERMISSION_DENIED', 'forbidden'], ['NOT_ALLOWED', 'forbidden'],
  ['NOT_FOUND', 'unsupported'], ['METHOD_NOT_ALLOWED', 'unsupported'], ['UNSUPPORTED', 'unsupported'], ['NOT_IMPLEMENTED', 'unsupported'],
  ['INTERNAL_ERROR', 'server_error'], ['SERVER_ERROR', 'server_error']
]);

function classifyServerText(value) {
  if (typeof value !== 'string' || !value || value.length > 256) return undefined;
  const text = value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const exact = SERVER_REASONS.get(text);
  if (exact) return exact;
  if (text.includes('TURNSTILE') || text.includes('CAPTCHA')) return 'captcha';
  if (text.includes('2FA') || text.includes('TOTP') || text.includes('TWO_FACTOR')) return 'two_factor';
  if (text.includes('LOGIN_AGREEMENT') || text.includes('AGREEMENT_REQUIRED') || text.includes('ACCEPT_AGREEMENT')) return 'agreement';
  if (text.includes('NEW_API_USER') || (text.includes('USER_ID') && (text.includes('REQUIRED') || text.includes('MISSING') || text.includes('INVALID')))) return 'user_id_required';
  if ((text.includes('CHECKIN') || text.includes('CHECK_IN')) && (text.includes('NOT_ENABLED') || text.includes('DISABLED'))) return 'disabled';
  if ((text.includes('CHECKIN') || text.includes('CHECK_IN')) && text.includes('ALREADY')) return 'already_done';
  if ((text.includes('INSUFFICIENT') && (text.includes('BALANCE') || text.includes('QUOTA') || text.includes('CREDIT') || text.includes('FUND'))) ||
      text.includes('OUT_OF_CREDIT') || text.includes('BALANCE_INSUFFICIENT') || text.includes('QUOTA_EXHAUSTED') || text.includes('NO_BALANCE')) {
    return 'insufficient_balance';
  }
  if (/签到.*(?:未启用|未开启|已关闭)|未开启签到|未启用签到/.test(value)) return 'disabled';
  if (/今日已签到|今天已签到|请勿重复签到|已签到/.test(value)) return 'already_done';
  if (/未登录|令牌无效|无权访问|访问令牌.*无效|token.*(?:expired|invalid)/i.test(value)) return 'credentials';
  if (/new-api-user|缺少.*用户\s*id|用户\s*id.*(?:不匹配|无效|不能为空)/i.test(value)) return 'user_id_required';
  return undefined;
}
function serverReason(body) {
  if (!isObject(body)) return undefined;
  const data = isObject(body.data) ? body.data : {};
  const errObj = isObject(body.error) ? body.error : {};
  for (const candidate of [
    body.reason, body.error, body.message, body.msg, body.code,
    errObj.reason, errObj.code, errObj.type, errObj.message,
    data.reason, data.error, data.message, data.msg, data.code,
  ]) {
    const reason = classifyServerText(candidate);
    if (reason) return reason;
  }
  return undefined;
}
function parseJson(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try { const value = JSON.parse(text); return isObject(value) ? value : null; } catch { return null; }
}
function transportError(error, timedOut, callerAborted) {
  if (error instanceof ApiError) return error;
  const name = error && typeof error.name === 'string' ? error.name : '';
  const message = error && typeof error.message === 'string' ? error.message.toLowerCase() : '';
  if (timedOut || name === 'TimeoutError') return new ApiError('timeout', 'The request timed out.', { reason: 'timeout' });
  if (callerAborted || name === 'AbortError') return new ApiError('aborted', 'The request was cancelled.', { reason: 'aborted' });
  if (message.includes('redirect')) return new ApiError('redirect', 'The server attempted an unexpected redirect.', { reason: 'redirect' });
  return new ApiError('network', 'The network request failed.', { reason: 'network' });
}
const tooLarge = () => new ApiError('body_too_large', 'The server response was too large.', { reason: 'body_too_large' });

function withBudget(signal, ms) {
  if (typeof AbortSignal?.timeout === 'function' && typeof AbortSignal?.any === 'function') {
    const timeout = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms); timer.unref?.();
  return controller.signal;
}
async function readBoundedBody(response, onError, controller) {
  const headerLength = response.headers?.get?.('content-length');
  if (headerLength && Number(headerLength) > MAX_BODY) { controller.abort(); throw tooLarge(); }
  const contentType = String(response.headers?.get?.('content-type') || '');
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader(), chunks = []; let total = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        const chunk = next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value || []);
        total += chunk.byteLength;
        if (total > MAX_BODY) { try { await reader.cancel(); } catch {} throw tooLarge(); }
        chunks.push(chunk);
      }
    } catch (error) {
      throw error instanceof ApiError ? error : onError(error);
    } finally { try { reader.releaseLock?.(); } catch {} }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { text: new TextDecoder().decode(bytes), contentType };
  }
  if (typeof response.text === 'function') {
    let text; try { text = await response.text(); } catch (error) { throw onError(error); }
    if (typeof text === 'string' && new TextEncoder().encode(text).byteLength > MAX_BODY) throw tooLarge();
    return { text: typeof text === 'string' ? text : '', contentType };
  }
  return { text: '', contentType };
}
/** Read the complete Gemini catalog before exposing it to routing or group migration. */
export async function request(site, path, opts = {}) {
  if (opts.format !== 'gemini') return requestPage(site, path, opts);
  const scoped = { ...opts, signal: withBudget(opts.signal, opts.timeoutMs || DEFAULT_TIMEOUT) };
  const models = [], seen = new Set();
  let pageToken;
  do {
    const page = await requestPage(site, path, scoped, pageToken);
    for (const model of page.models) models.push(model);
    pageToken = page.nextPageToken;
    if (pageToken != null && (typeof pageToken !== 'string' || seen.has(pageToken))) {
      throw new ApiError('invalid_response', 'The server returned an invalid model page token.', { reason: 'malformed' });
    }
    seen.add(pageToken);
  } while (pageToken);
  return models;
}

/** Fetch one bounded response, encoding Gemini's opaque cursor as a query value. */
async function requestPage(site, path, opts, pageToken) {
  const { url, base, prefix } = endpoint(site, path);
  if (opts.format !== undefined && !['openai', 'gemini', 'raw', 'newapi'].includes(opts.format)) throw new ApiError('invalid_format', 'The response format is not supported.', { reason: 'invalid_format' });
  url.search = querySuffix(opts.query);
  if (pageToken) url.searchParams.set('pageToken', pageToken);
  const method = String(opts.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new ApiError('invalid_method', 'The request method is not supported.', { reason: 'invalid_method' });
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new ApiError('internal_error', 'The network client is unavailable.');
  const headers = { accept: 'application/json' };
  if (opts.token !== undefined && opts.token !== null) {
    if (!nonEmpty(opts.token)) throw new ApiError('invalid_token', 'The access token is invalid.', { reason: 'invalid_token' });
    if (opts.format === 'gemini') headers['x-goog-api-key'] = opts.token;
    else headers.authorization = `Bearer ${opts.token}`;
  }
  if (opts.userId !== undefined && opts.userId !== null && String(opts.userId).trim() !== '') {
    const uid = String(opts.userId).trim();
    if (/^\d{1,15}$/.test(uid)) headers['new-api-user'] = uid;
  }
  let body;
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    try { body = JSON.stringify(opts.body); } catch { throw new ApiError('invalid_input', 'The request body is invalid.', { reason: 'invalid_input' }); }
  }
  const controller = new AbortController();
  let timedOut = false, callerAborted = Boolean(opts.signal?.aborted);
  const onAbort = () => { callerAborted = true; controller.abort(); };
  if (opts.signal && !opts.signal.aborted) opts.signal.addEventListener('abort', onAbort, { once: true });
  const timeout = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  const cleanup = () => { clearTimeout(timer); if (opts.signal) opts.signal.removeEventListener('abort', onAbort); };
  try {
    if (callerAborted) throw new ApiError('aborted', 'The request was cancelled.', { reason: 'aborted' });
    let response;
    try { response = await fetchImpl(url.href, { method, headers, body, redirect: 'error', signal: controller.signal }); }
    catch (error) { throw transportError(error, timedOut, callerAborted); }
    if (!response || typeof response !== 'object') throw new ApiError('invalid_response', 'The server returned an invalid response.', { reason: 'malformed' });
    if (response.redirected === true || response.type === 'opaqueredirect' || !responseInScope(response, base, prefix)) {
      throw new ApiError('redirect', 'The server attempted an unexpected redirect.', { reason: 'redirect' });
    }
    const { text, contentType } = await readBoundedBody(response, (error) => transportError(error, timedOut, callerAborted), controller);
    const status = Number.isInteger(response.status) ? response.status : 0;
    if (status < 200 || status >= 300) {
      const parsed = parseJson(text), reason = (parsed && serverReason(parsed)) || httpReason(status);
      const serverCode = Number.isInteger(parsed?.code) ? parsed.code : undefined;
      throw new ApiError('http_error', httpMessage(status, reason), { status, reason, serverCode });
    }
    if (opts.allowEmpty === true && (status === 204 || !text.trim())) return null;
    if (/html/i.test(contentType)) throw new ApiError('invalid_response', 'The server returned an unsupported response.', { status, reason: 'unsupported' });
    const parsed = parseJson(text);
    if (!parsed) throw new ApiError('invalid_response', 'The server returned an invalid response.', { status, reason: 'malformed' });
    const serverCode = Number.isInteger(parsed.code) ? parsed.code : undefined;
    if (opts.format === 'openai') {
      if (Object.hasOwn(parsed, 'code') && parsed.code !== 0) throw new ApiError('api_error', 'The server rejected the request.', { status, serverCode, reason: serverReason(parsed) || 'rejected' });
      if (parsed.object !== 'list' || !Array.isArray(parsed.data)) {
        throw new ApiError('invalid_response', 'The server returned an invalid model list.', { status, reason: 'malformed' });
      }
      return parsed.data;
    }
    if (opts.format === 'gemini') {
      if (Object.hasOwn(parsed, 'code') && parsed.code !== 0) throw new ApiError('api_error', 'The server rejected the request.', { status, serverCode, reason: serverReason(parsed) || 'rejected' });
      if (!Array.isArray(parsed.models)) {
        throw new ApiError('invalid_response', 'The server returned an invalid model list.', { status, reason: 'malformed' });
      }
      const models = parsed.models
        .map((entry) => {
          if (!isObject(entry)) return null;
          const rawName = nonEmpty(entry.name) ? entry.name.trim() : nonEmpty(entry.id) ? entry.id.trim() : '';
          const id = rawName.replace(/^models\//, '');
          if (!id) return null;
          const display = nonEmpty(entry.displayName) ? entry.displayName.trim() : id;
          return { ...entry, id, name: display };
        })
        .filter(Boolean);
      return { models, nextPageToken: parsed.nextPageToken };
    }
    if (opts.format === 'raw') {
      return parsed;
    }
    if (opts.format === 'newapi') {
      if (parsed.success === false) {
        const reason = serverReason(parsed) || 'rejected';
        throw new ApiError('api_error', httpMessage(status, reason), { status, reason });
      }
      if (parsed.success !== true) {
        throw new ApiError('invalid_response', 'The server returned an invalid response.', { status, reason: 'malformed' });
      }
      return opts.fullEnvelope === true ? parsed : parsed.data;
    }
    if (parsed.code !== 0) throw new ApiError('api_error', 'The server rejected the request.', { status, serverCode, reason: serverReason(parsed) || 'rejected' });
    return parsed.data;
  } finally { cleanup(); }
}
function authFailure(error) {
  const err = error instanceof ApiError ? error : new ApiError('transient', 'Sign-in could not be completed.', { reason: 'unknown' });
  let reason = err.reason;
  if (!reason && err.status === 401) reason = 'credentials';
  if (!reason && err.status === 403) reason = 'forbidden';
  if (!reason && err.status === 429) reason = 'rate_limit';
  if (!reason && err.status >= 500) reason = 'server_error';
  if (reason === 'unauthorized') reason = 'credentials';
  const map = {
    credentials: ['credentials', 'Email or password was rejected.'],
    user_id_required: ['user_id_required', 'This New API site requires a User ID (New-Api-User) alongside the access token.'],
    captcha: ['captcha_required', 'Sign-in requires a captcha or Turnstile verification; sign in in a browser and use the browser token method instead.'],
    agreement: ['agreement_required', 'Sign-in requires accepting the site login agreement; sign in in a browser and use the browser token method instead.'],
    two_factor: ['two_factor_required', 'Sign-in requires two-factor authentication, which is not supported here.'], rate_limit: ['rate_limited', 'Too many requests; try again later.'],
    disabled: ['disabled', 'This account is disabled on the server.'], forbidden: ['sign_in_rejected', 'The server rejected sign-in for this account.'],
    unsupported: ['unsupported', 'The server does not support this endpoint.'], server_error: ['transient', 'The server is temporarily unavailable; try again later.'],
    bad_request: ['sign_in_rejected', 'The server rejected the sign-in request.']
  };
  if (map[reason]) return new ApiError(map[reason][0], map[reason][1], { status: err.status, reason });
  if (err.status >= 500 || ['network', 'timeout', 'aborted', 'redirect'].includes(err.code)) return new ApiError('transient', 'Sign-in failed due to a temporary server or network problem.', { status: err.status, reason: 'transient' });
  return new ApiError('sign_in_rejected', 'The server rejected sign-in.', { status: err.status, reason: 'rejected' });
}
function parseTokenData(data) {
  if (!isObject(data)) badToken();
  if (data.requires_2fa || data.requires_totp || data.two_factor_required) throw new ApiError('two_factor_required', 'Sign-in requires two-factor authentication, which is not supported here.', { status: 200, reason: 'two_factor' });
  if (data.requires_captcha || data.captcha_required) throw new ApiError('captcha_required', 'Sign-in requires a captcha; complete it in a browser and retry.', { status: 200, reason: 'captcha' });
  if (!nonEmpty(data.access_token)) badToken('missing_token');
  if (data.token_type != null && (typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer')) badToken('token_type');
  let expiresAt;
  if (typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0) expiresAt = Date.now() + Math.round(data.expires_in * 1000);
  return { accessToken: data.access_token, refreshToken: nonEmpty(data.refresh_token) ? data.refresh_token : undefined, expiresAt };
}
export async function login(site, email, password, opts = {}) {
  const canonical = normalizeSite(site);
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || password.length === 0) throw new ApiError('invalid_input', 'Email and password are required.', { reason: 'invalid_input' });
  let data;
  try { data = await request(canonical, LOGIN_PATH, { fetchImpl: opts.fetchImpl, signal: opts.signal, timeoutMs: opts.timeoutMs, method: 'POST', body: { email, password } }); }
  catch (error) { throw authFailure(error); }
  const tokens = parseTokenData(data), user = isObject(data?.user) ? data.user : {};
  return { type: 'api', key: '', metadata: { site: canonical, email, ...(nonEmpty(user.username) ? { username: user.username } : {}), password, accessToken: tokens.accessToken,
    ...(tokens.refreshToken !== undefined ? { refreshToken: tokens.refreshToken } : {}), ...(tokens.expiresAt !== undefined ? { expiresAt: tokens.expiresAt } : {}) } };
}
function stripWrappingQuotes(text) {
  let value = text.trim();
  while (value.length >= 2 && (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('`') && value.endsWith('`')) ||
    (value.startsWith('\u2018') && value.endsWith('\u2019')) ||
    (value.startsWith('\u201c') && value.endsWith('\u201d'))
  )) {
    value = value.slice(1, -1).trim();
  }
  return value;
}
function cleanTokenValue(value) {
  if (typeof value !== 'string') return '';
  let text = stripWrappingQuotes(value);
  text = text.replace(/^authorization\s*:\s*/i, '').trim();
  text = text.replace(/^bearer\s+/i, '').trim();
  text = stripWrappingQuotes(text);
  if (!text || text.length > 8192 || /^(?:null|undefined)$/i.test(text) || /[\s\u0000-\u001f\u007f]/.test(text)) return '';
  return text;
}
function jwtExpiryMs(token) {
  if (typeof token !== 'string') return undefined;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof payload?.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return Math.round(payload.exp * 1000);
    }
  } catch {}
  return undefined;
}
function parseTokenObject(obj) {
  if (!isObject(obj)) return null;
  const src = isObject(obj.data) && !obj.access_token && !obj.auth_token && !obj.accessToken && !obj.token && !obj.refresh_token && !obj.refreshToken
    ? obj.data
    : obj;
  const accessToken = cleanTokenValue(src.access_token ?? src.auth_token ?? src.accessToken ?? src.token);
  const refreshToken = cleanTokenValue(src.refresh_token ?? src.refreshToken);
  const rawExp = src.expires_at ?? src.token_expires_at ?? src.expiresAt;
  const parsedExp = timestamp(rawExp);
  const expiresAt = Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : undefined;
  if (!accessToken || !refreshToken) return null;
  return {
    accessToken,
    refreshToken,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    singleToken: false,
  };
}
function tryParseJsonObjectCandidate(candidate) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const direct = parseJson(trimmed);
    if (direct) return direct;
    // Handle JS console single-quoted string with escaped quotes, e.g. '{\"auth_token\":\"...\"}'
    if (trimmed.includes('\\"')) {
      const unescaped = trimmed.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      const reparsed = parseJson(unescaped);
      if (reparsed) return reparsed;
    }
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const decoded = JSON.parse(trimmed);
      if (typeof decoded === 'string') return tryParseJsonObjectCandidate(decoded);
    } catch {}
  }
  return null;
}
export function parseBrowserTokenInput(input) {
  const missingPairError = () => new ApiError(
    'invalid_input',
    '请粘贴同时包含 auth_token 和 refresh_token 的 JSON（不支持仅输入单个 auth_token）。',
    { reason: 'invalid_input' },
  );
  if (isObject(input)) {
    const parsed = parseTokenObject(input);
    if (parsed) return parsed;
    throw missingPairError();
  }
  if (typeof input !== 'string') {
    throw missingPairError();
  }
  const raw = input.trim();
  if (!raw || raw.length > 16_384) {
    throw missingPairError();
  }
  const candidates = [raw];
  const unquoted = stripWrappingQuotes(raw);
  if (unquoted && unquoted !== raw) candidates.push(unquoted);
  for (const candidate of candidates) {
    const obj = tryParseJsonObjectCandidate(candidate);
    if (obj) {
      const parsed = parseTokenObject(obj);
      if (parsed) return parsed;
      throw missingPairError();
    }
  }
  throw missingPairError();
}
export async function loginWithToken(site, tokenInput, opts = {}) {
  const canonical = normalizeSite(site);
  const parsed = parseBrowserTokenInput(tokenInput);
  let accessToken = parsed.accessToken;
  let refreshToken = parsed.refreshToken;
  let expiresAt = parsed.expiresAt;
  const fetchMe = (token) => request(canonical, ME_PATH, { fetchImpl: opts.fetchImpl, signal: opts.signal, timeoutMs: opts.timeoutMs, token });
  let data;
  if (accessToken) {
    try {
      data = await fetchMe(accessToken);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw authFailure(error);
      const candidateRefresh = refreshToken || (parsed.singleToken ? accessToken : '');
      if (!candidateRefresh) throw authFailure(error);
      let refreshed;
      try { refreshed = await awaitWithSignal(refreshTokens(canonical, candidateRefresh, opts), opts.signal); } catch { throw authFailure(error); }
      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken ?? candidateRefresh;
      expiresAt = refreshed.expiresAt;
      try { data = await fetchMe(accessToken); } catch (retryError) { throw authFailure(retryError); }
    }
  } else {
    let refreshed;
    try { refreshed = await awaitWithSignal(refreshTokens(canonical, refreshToken, opts), opts.signal); } catch (error) { throw authFailure(error); }
    accessToken = refreshed.accessToken;
    refreshToken = refreshed.refreshToken ?? refreshToken;
    expiresAt = refreshed.expiresAt;
    try { data = await fetchMe(accessToken); } catch (error) { throw authFailure(error); }
  }
  if (!isObject(data)) badToken('malformed');
  if (expiresAt === undefined) expiresAt = jwtExpiryMs(accessToken);
  const email = [data.email, data.username, data.id !== undefined && data.id !== null ? `user-${String(data.id)}` : ''].find(nonEmpty) || 'sub2api-user';
  const username = nonEmpty(data.username) ? data.username : undefined;
  return {
    type: 'api',
    key: '',
    metadata: {
      site: canonical,
      email,
      ...(username ? { username } : {}),
      accessToken,
      ...(nonEmpty(refreshToken) ? { refreshToken } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    },
  };
}
/** Return true when the stored auth record targets a New API site. */
export function isNewApiAuth(auth) {
  return authField(auth, 'siteType') === 'newapi';
}
function validQuotaPerUnit(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 1e12 ? n : NEWAPI_DEFAULT_QUOTA_PER_UNIT;
}
function parseNewApiUserId(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (!/^\d{1,15}$/.test(text)) {
    throw new ApiError('invalid_input', 'New API 用户 ID 必须为正整数。', { reason: 'invalid_input' });
  }
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new ApiError('invalid_input', 'New API 用户 ID 必须为正整数。', { reason: 'invalid_input' });
  }
  return n;
}
/** Parse a New API access token (raw nap_/legacy token or JSON with optional user_id). */
export function parseNewApiTokenInput(input, userIdInput) {
  const invalidError = () => new ApiError(
    'invalid_input',
    '请输入有效的 New API 访问令牌（如 nap_...）。',
    { reason: 'invalid_input' },
  );
  let parsedUserId = parseNewApiUserId(userIdInput);
  if (isObject(input)) {
    const src = isObject(input.data) && !input.access_token && !input.token && !input.accessToken && !input.key
      ? input.data
      : input;
    const accessToken = cleanTokenValue(src.access_token ?? src.token ?? src.accessToken ?? src.key);
    if (!accessToken) throw invalidError();
    if (parsedUserId === undefined) parsedUserId = parseNewApiUserId(src.user_id ?? src.userId);
    return { accessToken, ...(parsedUserId !== undefined ? { userId: parsedUserId } : {}) };
  }
  if (typeof input !== 'string') throw invalidError();
  const raw = input.trim();
  if (!raw || raw.length > 8192) throw invalidError();
  const candidates = [raw];
  const unquoted = stripWrappingQuotes(raw);
  if (unquoted && unquoted !== raw) candidates.push(unquoted);
  for (const candidate of candidates) {
    const obj = tryParseJsonObjectCandidate(candidate);
    if (obj) return parseNewApiTokenInput(obj, parsedUserId);
  }
  const accessToken = cleanTokenValue(raw);
  if (!accessToken) throw invalidError();
  return { accessToken, ...(parsedUserId !== undefined ? { userId: parsedUserId } : {}) };
}
/** Authenticate against a New API site using a Personal Access Token (nap_...) or system access token. */
export async function loginWithNewApiToken(site, tokenInput, opts = {}) {
  const canonical = normalizeSite(site);
  const parsed = parseNewApiTokenInput(tokenInput, opts.userId);
  let data;
  try {
    data = await request(canonical, NEWAPI_SELF_PATH, {
      fetchImpl: opts.fetchImpl,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      token: parsed.accessToken,
      userId: parsed.userId,
      format: 'newapi',
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405 || error.reason === 'unsupported')) {
      throw new ApiError('unsupported', '该站点未提供 New API 接口（/api/user/self），请确认站点地址和登录方式。', { status: error.status, reason: 'unsupported' });
    }
    throw authFailure(error);
  }
  if (!isObject(data)) badToken('malformed');
  let resolvedUserId = parsed.userId;
  if (typeof data.id === 'number' && Number.isSafeInteger(data.id) && data.id > 0) resolvedUserId = data.id;
  let quotaPerUnit = NEWAPI_DEFAULT_QUOTA_PER_UNIT;
  try {
    const statusData = await request(canonical, NEWAPI_STATUS_PATH, {
      fetchImpl: opts.fetchImpl,
      signal: opts.signal,
      timeoutMs: Math.min(opts.timeoutMs || DEFAULT_TIMEOUT, 5_000),
      format: 'newapi',
    });
    if (isObject(statusData)) quotaPerUnit = validQuotaPerUnit(statusData.quota_per_unit);
  } catch {}
  const email = [data.email, data.username, data.display_name, resolvedUserId !== undefined ? `user-${resolvedUserId}` : ''].find(nonEmpty) || 'newapi-user';
  const username = [data.username, data.display_name].find(nonEmpty);
  return {
    type: 'api',
    key: '',
    metadata: {
      site: canonical,
      siteType: 'newapi',
      email,
      ...(username ? { username } : {}),
      ...(resolvedUserId !== undefined ? { userId: resolvedUserId } : {}),
      accessToken: parsed.accessToken,
      quotaPerUnit,
    },
  };
}
export function authField(auth, key) {
  const source = isObject(auth) ? auth : {}, metadata = isObject(source.metadata) ? source.metadata : {};
  return own(metadata, key) && metadata[key] !== undefined && metadata[key] !== null ? metadata[key] : source[key];
}

function credentials(auth) {
  const loginEmail = authField(auth, 'loginEmail');
  const fallbackEmail = authField(auth, 'email');
  return { site: authField(auth, 'site'), siteType: authField(auth, 'siteType'),
    userId: authField(auth, 'userId'), quotaPerUnit: authField(auth, 'quotaPerUnit'),
    email: nonEmpty(loginEmail) ? loginEmail : fallbackEmail,
    username: authField(auth, 'username'), password: authField(auth, 'password'),
    accessToken: authField(auth, 'accessToken'), refreshToken: authField(auth, 'refreshToken'), expiresAt: authField(auth, 'expiresAt') };
}
function mergeAuth(auth, updates) {
  const source = isObject(auth) ? auth : {}, result = { ...source }, nested = isObject(source.metadata);
  const flat = !nested || CRED_FIELDS.some((key) => own(source, key));
  if (nested) result.metadata = { ...source.metadata };
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) { if (nested) delete result.metadata[key]; if (flat) delete result[key]; }
    else { if (nested) result.metadata[key] = value; if (flat) result[key] = value; }
  }
  return result;
}
function timestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string' || !value.trim()) return NaN;
  if (/^\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return Date.parse(value);
}
function usableToken(creds, now) {
  if (!nonEmpty(creds.accessToken)) return false;
  if (creds.expiresAt === undefined || creds.expiresAt === null) return true;
  const expiry = timestamp(creds.expiresAt);
  return Number.isFinite(expiry) && expiry > now;
}
function explicitlyInvalidRefresh(error) {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 429 || error.status >= 500) return false;
  if (['captcha', 'two_factor', 'rate_limit', 'disabled', 'forbidden', 'server_error'].includes(error.reason)) return false;
  return error.status === 401 || error.reason === 'credentials';
}
const REFRESH_CACHE_TTL = 60_000;
const REFRESH_CACHE_LIMIT = 64;
const refreshStateByFetch = new WeakMap();
function refreshStateFor(fetchImpl) {
  const key = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  if (typeof key !== 'function') return null;
  let state = refreshStateByFetch.get(key);
  if (!state) {
    state = { flights: new Map(), recent: new Map() };
    refreshStateByFetch.set(key, state);
  }
  return state;
}
/** Cancel the wait while still observing completion of the underlying operation. */
function awaitWithSignal(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new ApiError('aborted', 'The request was cancelled.', { reason: 'aborted' }));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}
function rememberRotatedTokens(state, flightKey, tokens) {
  if (!state || !tokens) return;
  state.recent.delete(flightKey);
  state.recent.set(flightKey, { tokens, at: Date.now() });
  while (state.recent.size > REFRESH_CACHE_LIMIT) {
    state.recent.delete(state.recent.keys().next().value);
  }
}
function readRotatedTokens(state, flightKey) {
  if (!state) return null;
  const entry = state.recent.get(flightKey);
  if (!entry) return null;
  const now = Date.now();
  if (now - entry.at >= REFRESH_CACHE_TTL || (entry.tokens.expiresAt !== undefined && entry.tokens.expiresAt <= now)) {
    state.recent.delete(flightKey);
    return null;
  }
  return entry.tokens;
}
async function refreshTokens(site, refreshToken, opts) {
  if (opts?.signal?.aborted) throw new ApiError('aborted', 'The request was cancelled.', { reason: 'aborted' });
  const state = refreshStateFor(opts?.fetchImpl);
  const flightKey = `${site}\n${refreshToken}`;
  const cached = readRotatedTokens(state, flightKey);
  if (cached) return cached;
  const existing = state?.flights.get(flightKey);
  if (existing) return existing;
  // Keep an in-flight rotation decoupled from a single waiter's abort signal so
  // concurrent callers share one single-use refresh and never lose rotated tokens.
  const flight = (async () => {
    const data = await request(site, REFRESH_PATH, { fetchImpl: opts?.fetchImpl, timeoutMs: opts?.timeoutMs, method: 'POST', body: { refresh_token: refreshToken } });
    const tokens = parseTokenData(data);
    if (nonEmpty(tokens.refreshToken) && tokens.refreshToken !== refreshToken) {
      rememberRotatedTokens(state, flightKey, tokens);
    }
    return tokens;
  })();
  if (state) {
    state.flights.set(flightKey, flight);
    const cleanup = () => {
      if (state.flights.get(flightKey) === flight) state.flights.delete(flightKey);
    };
    flight.then(cleanup, cleanup);
  } else {
    flight.catch(() => {});
  }
  return flight;
}
async function loginInto(auth, creds, site, opts) {
  const record = await login(site, creds.email, creds.password, opts), metadata = record.metadata;
  const previousEmail = authField(auth, 'email');
  const updates = { site: metadata.site, email: nonEmpty(previousEmail) ? previousEmail : metadata.email, loginEmail: metadata.email,
    password: metadata.password, accessToken: metadata.accessToken, refreshToken: metadata.refreshToken, expiresAt: metadata.expiresAt };
  if (metadata.username !== undefined) updates.username = metadata.username;
  return mergeAuth(auth, updates);
}
function applyTokens(auth, tokens) {
  return mergeAuth(auth, { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt, ...(tokens.refreshToken !== undefined ? { refreshToken: tokens.refreshToken } : {}) });
}
async function reloadFreshAuth(site, opts) {
  if (typeof opts?.reload !== 'function') return null;
  let reloaded;
  try { reloaded = await opts.reload(); } catch { return null; }
  if (!isObject(reloaded)) return null;
  const freshCreds = credentials(reloaded);
  if (!nonEmpty(freshCreds.site)) return null;
  try { if (normalizeSite(freshCreds.site) !== site) return null; } catch { return null; }
  return reloaded;
}
function hasUsableFreshSession(freshCreds, prevCreds, force, now) {
  if (!usableToken(freshCreds, now)) return false;
  if (!force) return true;
  return nonEmpty(freshCreds.accessToken) && freshCreds.accessToken !== prevCreds.accessToken;
}
async function renewSession(auth, opts, force) {
  const creds = credentials(auth);
  if (creds.siteType === 'newapi') {
    if (!force && nonEmpty(creds.accessToken)) return auth;
    throw new ApiError('session_expired', 'Sign-in is required.', { status: 401, reason: 'credentials' });
  }
  if (!force && usableToken(creds, Date.now())) return auth;
  const site = normalizeSite(creds.site);
  let activeAuth = auth, activeCreds = creds;
  const preFresh = await reloadFreshAuth(site, opts);
  if (preFresh) {
    const preCreds = credentials(preFresh);
    if (hasUsableFreshSession(preCreds, activeCreds, force, Date.now())) return preFresh;
    if (nonEmpty(preCreds.refreshToken) && preCreds.refreshToken !== activeCreds.refreshToken) {
      activeAuth = preFresh;
      activeCreds = preCreds;
    }
  }
  if (nonEmpty(activeCreds.refreshToken)) {
    try {
      const tokens = await refreshTokens(site, activeCreds.refreshToken, opts);
      return applyTokens(activeAuth, tokens);
    } catch (error) {
      if (explicitlyInvalidRefresh(error)) {
        const postFresh = await reloadFreshAuth(site, opts);
        if (postFresh) {
          const postCreds = credentials(postFresh);
          if (hasUsableFreshSession(postCreds, activeCreds, true, Date.now())) return postFresh;
          if (nonEmpty(postCreds.refreshToken) && postCreds.refreshToken !== activeCreds.refreshToken) {
            try {
              const tokens = await refreshTokens(site, postCreds.refreshToken, opts);
              return applyTokens(postFresh, tokens);
            } catch (retryError) {
              if (!explicitlyInvalidRefresh(retryError)) throw authFailure(retryError);
              activeAuth = postFresh;
              activeCreds = postCreds;
              error = retryError;
            }
          }
        }
        if (nonEmpty(activeCreds.email) && typeof activeCreds.password === 'string' && activeCreds.password.length > 0) return loginInto(activeAuth, activeCreds, site, opts);
        throw new ApiError('session_expired', 'Sign-in is required.', { status: error.status, reason: 'refresh_invalid' });
      }
      throw authFailure(error);
    }
  }
  if (nonEmpty(activeCreds.email) && typeof activeCreds.password === 'string' && activeCreds.password.length > 0) return loginInto(activeAuth, activeCreds, site, opts);
  throw new ApiError('session_expired', 'Sign-in is required.', { reason: 'no_credentials' });
}
async function persist(save, auth) {
  if (typeof save !== 'function') return;
  try { await save(auth); } catch {}
}
/** Finish saving a single-use rotation even after the caller stops waiting for its request. */
async function renewAndPersist(auth, opts, force) {
  const updated = await renewSession(auth, opts, force);
  if (updated !== auth) await persist(opts.save, updated);
  return updated;
}
/** Acquire a session while letting the caller cancel its wait for a shared rotation. */
export async function ensureSession(auth, opts = {}) {
  return awaitWithSignal(renewAndPersist(auth, opts, false), opts.signal);
}
function requestAuth(auth, path, opts) {
  const creds = credentials(auth);
  const newApi = creds.siteType === 'newapi';
  return request(creds.site, path, {
    token: creds.accessToken,
    ...(newApi && creds.userId !== undefined ? { userId: creds.userId } : {}),
    ...(opts.format !== undefined ? { format: opts.format } : newApi ? { format: 'newapi' } : {}),
    ...(opts.fullEnvelope === true ? { fullEnvelope: true } : {}),
    fetchImpl: opts.fetchImpl,
    signal: opts.signal,
    timeoutMs: opts.timeoutMs,
    method: opts.method,
    body: opts.body,
    query: opts.query,
    allowEmpty: opts.allowEmpty,
  });
}
/** Send a cancellable panel request while letting an issued rotation finish saving. */
export async function authenticatedRequest(auth, path, opts = {}) {
  return awaitWithSignal(requestWithSession(auth, path, opts), opts.signal);
}

/** Finish any issued rotation before a failed catalog read can fall back to cached account data. */
async function requestWithSession(auth, path, opts) {
  safePath(path);
  let current = await renewAndPersist(auth, opts, false);
  try { return { data: await requestAuth(current, path, opts), auth: current }; } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (opts.noReplay === true) {
      throw new ApiError('session_expired', 'Sign-in expired while changing API keys; sign in again.', { status: 401, reason: 'unauthorized' });
    }
    try { current = await renewAndPersist(current, opts, true); } catch (renewError) {
      if (renewError instanceof ApiError && renewError.code === 'session_expired') throw renewError;
      throw authFailure(renewError);
    }
    try { return { data: await requestAuth(current, path, opts), auth: current }; } catch (retryError) {
      if (retryError instanceof ApiError && retryError.status === 401) throw new ApiError('session_expired', 'Sign-in is required.', { status: 401, reason: 'unauthorized' });
      throw retryError;
    }
  }
}
function safeKeyId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(value) && value !== '.' && value !== '..') return value;
  return null;
}
/** Allow numeric IDs or safe non-ASCII group names used by New API (e.g. "gptplus", "生图"). */
function safeGroupId(value) {
  const strict = safeKeyId(value);
  if (strict !== null) return strict;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80 || trimmed === '.' || trimmed === '..') return null;
  if (/[\u0000-\u001f\u007f\/\\?#%]/.test(trimmed)) return null;
  return trimmed;
}
function sanitizeProtocols(list) {
  if (!Array.isArray(list)) return undefined;
  const valid = [...new Set(list.filter((item) => typeof item === 'string' && VALID_NATIVE_PROTOCOLS.has(item)))];
  return valid.length ? valid : undefined;
}
function safeLabel(value, max = 80) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\b(?:sk|rk|pk|AIza|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9._-]{6,}/gi, '***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
function keyName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ApiError('invalid_key_name', 'The API key name is invalid.', { reason: 'invalid_key_name' });
  }
  return name;
}
function groupKeyId(value) {
  const id = safeKeyId(value);
  if (id === null) throw new ApiError('invalid_group', 'The group selection is invalid.', { reason: 'invalid_group' });
  if (typeof id === 'string' && /^\d{1,15}$/.test(id) && Number.isSafeInteger(Number(id))) return Number(id);
  return id;
}
function groupList(data) {
  if (Array.isArray(data)) return data;
  if (isObject(data)) {
    for (const key of ['items', 'groups', 'list', 'data']) if (Array.isArray(data[key])) return data[key];
  }
  return null;
}
function parseRateMultiplier(...candidates) {
  for (const value of candidates) {
    let n;
    if (typeof value === 'number') n = value;
    else if (typeof value === 'string' && value.trim()) n = Number(value.trim());
    else continue;
    if (Number.isFinite(n) && n >= 0 && n <= 10_000) return Number(n.toFixed(6));
  }
  return undefined;
}
function groupValue(item) {
  if (!isObject(item)) return null;
  const id = safeKeyId(item.id);
  if (id === null) return null;
  const name = safeLabel(item.name, 80);
  const platform = nonEmpty(item.platform) ? safeLabel(item.platform, 40) : undefined;
  const rateMultiplier = parseRateMultiplier(
    item.effective_rate_multiplier,
    item.resolved_rate_multiplier,
    item.user_rate_multiplier,
    item.rate_multiplier,
    item.multiplier,
  );
  if (item.status !== undefined && item.status !== null) {
    const status = typeof item.status === 'string' ? item.status.toLowerCase() : item.status;
    if (status !== 'active' && status !== 1) return null;
  }
  return {
    id,
    name: name || `#${id}`,
    ...(platform ? { platform } : {}),
    ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
  };
}

function parseKeyItem(item) {
  if (!isObject(item)) return null;
  const id = safeKeyId(item.id);
  if (id === null) return null;
  const key = item.key;
  const rawKey = typeof key === 'string' && key === key.trim() && key && !/\s|[*<>]/.test(key) && !/\.{3,}|…/.test(key)
    ? key : null;
  const statusRaw = item.status;
  const status = typeof statusRaw === 'string' ? statusRaw.toLowerCase() : statusRaw;
  const statusKnown = statusRaw !== undefined && statusRaw !== null;
  const active = status === 'active' || status === 1;
  const quota = typeof item.quota === 'number' && Number.isFinite(item.quota) && item.quota >= 0 ? item.quota : undefined;
  const used = typeof item.quota_used === 'number' && Number.isFinite(item.quota_used) && item.quota_used >= 0 ? item.quota_used : undefined;
  const hasExpiry = item.expires_at !== undefined && item.expires_at !== null;
  const expiry = hasExpiry ? timestamp(item.expires_at) : undefined;
  const expired = hasExpiry && (!Number.isFinite(expiry) || expiry <= Date.now());
  const exhausted = quota !== undefined && quota > 0 && used !== undefined && used >= quota;
  const group = isObject(item.group) ? item.group : {};
  const groupId = safeKeyId(item.group_id) ?? safeKeyId(group.id);
  const groupName = safeLabel(nonEmpty(group.name) ? group.name : item.group_name, 80);
  const platform = nonEmpty(group.platform) ? safeLabel(group.platform, 40)
    : nonEmpty(item.platform) ? safeLabel(item.platform, 40) : undefined;
  const rateMultiplier = parseRateMultiplier(
    item.effective_rate_multiplier,
    item.resolved_rate_multiplier,
    item.user_rate_multiplier,
    item.rate_multiplier,
    group.effective_rate_multiplier,
    group.resolved_rate_multiplier,
    group.user_rate_multiplier,
    group.rate_multiplier,
    group.multiplier,
  );
  const usable = Boolean(rawKey && active && !expired && !exhausted && quota !== undefined && used !== undefined);
  const result = {
    id, key: rawKey, name: safeLabel(item.name, 80), status, active, usable,
    unlimited: quota === 0,
    remaining: quota !== undefined && quota > 0 && used !== undefined ? quota - used : 0,
    ...(groupId !== null ? { groupId } : {}),
    ...(groupName ? { groupName } : {}),
    ...(platform ? { platform } : {}),
    ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
    ...(hasExpiry ? { expiresAt: item.expires_at } : {}),
  };
  // Why a parsed key is not usable, for callers that must tell an explicitly
  // disabled/expired/exhausted key list from one whose raw keys were masked.
  const unavailable = usable ? undefined
    : statusKnown && !active ? 'inactive'
    : expired ? 'expired'
    : exhausted ? 'exhausted'
    : !rawKey ? 'masked'
    : 'unknown';
  Object.defineProperty(result, 'unavailable', { value: unavailable, enumerable: false });
  return result;
}
function compareKeys(a, b) {
  if (a.unlimited !== b.unlimited) return a.unlimited ? -1 : 1;
  if (!a.unlimited && a.remaining !== b.remaining) return b.remaining - a.remaining;
  const an = Number(a.id), bn = Number(b.id);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a.id).localeCompare(String(b.id));
}
function compareKeyItems(a, b) {
  if (a.usable !== b.usable) return a.usable ? -1 : 1;
  return compareKeys(a, b);
}

function keysPage(data, expected) {
  if (!isObject(data) || !Array.isArray(data.items)) return null;
  const { total, page, page_size: pageSize, pages } = data;
  if (!Number.isInteger(total) || total < 0 || !Number.isInteger(page) || page !== expected) return null;
  if (!Number.isInteger(pageSize) || pageSize < 1 || !Number.isInteger(pages) || pages < 0) return null;
  if (pages === 0) {
    if (total !== 0 || page !== 1 || data.items.length !== 0) return null;
  } else if (page > pages) {
    return null;
  }
  if (data.items.length > pageSize) return null;
  return { items: data.items, total, page, pageSize, pages };
}

function keysError(error) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 405 || error.reason === 'unsupported')) {
    return new ApiError('keys_unsupported', 'Sub2API key listing is not supported by this server.', { status: error.status, reason: 'unsupported' });
  }
  if (error instanceof ApiError && (error.status === 401 || error.code === 'session_expired' || error.code === 'credentials')) {
    return new ApiError('keys_unavailable', 'Sub2API sign-in expired while reading model keys.', { status: 401, reason: 'credentials' });
  }
  return new ApiError('keys_unavailable', 'Sub2API model API keys could not be read.', { status: error?.status, reason: 'keys_unavailable' });
}

function normalizeNewApiRawKey(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key || /\s|[*<>]/.test(key) || /\.{3,}|…/.test(key)) return null;
  return key.startsWith('sk-') ? key : `sk-${key}`;
}

function parseNewApiKeyItem(item, quotaPerUnit) {
  if (!isObject(item)) return null;
  const id = safeKeyId(item.id);
  if (id === null) return null;
  const rawKey = normalizeNewApiRawKey(item.key);
  const status = item.status;
  const statusKnown = status !== undefined && status !== null;
  const active = status === 1 || status === 'active';
  const unlimited = item.unlimited_quota === true;
  const remainUnits = typeof item.remain_quota === 'number' && Number.isFinite(item.remain_quota) ? item.remain_quota : undefined;
  const hasExpiry = typeof item.expired_time === 'number' && Number.isFinite(item.expired_time) && item.expired_time > 0;
  const expiry = hasExpiry ? item.expired_time * 1000 : undefined;
  const expired = status === 3 || (hasExpiry && expiry <= Date.now());
  const exhausted = status === 4 || (!unlimited && remainUnits !== undefined && remainUnits <= 0);
  const rawGroup = typeof item.group === 'string' && item.group.trim() ? item.group.trim() : 'default';
  const groupId = safeGroupId(rawGroup);
  const groupName = safeLabel(rawGroup, 80);
  const remaining = !unlimited && remainUnits !== undefined && remainUnits > 0
    ? Number((remainUnits / quotaPerUnit).toFixed(6))
    : 0;
  const usable = Boolean(rawKey && active && !expired && !exhausted);
  const result = {
    id, key: rawKey, name: safeLabel(item.name, 80), status, active, usable,
    unlimited, remaining,
    ...(groupId !== null ? { groupId } : {}),
    ...(groupName ? { groupName } : {}),
    ...(hasExpiry ? { expiresAt: expiry } : {}),
  };
  const unavailable = usable ? undefined
    : expired ? 'expired'
    : exhausted ? 'exhausted'
    : statusKnown && !active ? 'inactive'
    : !rawKey ? 'masked'
    : 'unknown';
  Object.defineProperty(result, 'unavailable', { value: unavailable, enumerable: false });
  return result;
}

/** Read all tokens from a New API site and reveal masked keys for active tokens via POST /api/token/:id/key. */
async function readNewApiKeyList(auth, opts = {}) {
  const signal = withBudget(opts.signal, KEYS_BUDGET), scoped = { ...opts, signal };
  const quotaPerUnit = validQuotaPerUnit(authField(auth, 'quotaPerUnit'));
  let current = auth;
  const rawItems = [];
  let expectedTotal = null;
  try {
    const firstRes = await requestWithSession(current, NEWAPI_TOKEN_PATH, { ...scoped, format: 'newapi', query: { p: 0, size: KEYS_PAGE_SIZE } });
    current = firstRes.auth;
    if (Array.isArray(firstRes.data)) {
      rawItems.push(...firstRes.data);
      let page = 1;
      let prevLen = firstRes.data.length;
      while (prevLen >= KEYS_PAGE_SIZE && page < KEYS_MAX_PAGES) {
        const res = await requestWithSession(current, NEWAPI_TOKEN_PATH, { ...scoped, format: 'newapi', query: { p: page, size: KEYS_PAGE_SIZE } });
        current = res.auth;
        if (!Array.isArray(res.data)) throw new ApiError('keys_unsupported', 'New API returned an unsupported key list.', { reason: 'keys_unsupported' });
        rawItems.push(...res.data);
        prevLen = res.data.length;
        page++;
      }
      if (prevLen >= KEYS_PAGE_SIZE) {
        throw new ApiError('keys_incomplete', 'New API has too many key pages to read safely.', { reason: 'keys_incomplete' });
      }
      expectedTotal = rawItems.length;
    } else if (isObject(firstRes.data) && Array.isArray(firstRes.data.items)) {
      const total = firstRes.data.total;
      const pageSize = Number.isInteger(firstRes.data.page_size) && firstRes.data.page_size >= 1 ? firstRes.data.page_size : KEYS_PAGE_SIZE;
      if (!Number.isInteger(total) || total < 0) {
        throw new ApiError('keys_unsupported', 'New API returned an unsupported key list.', { reason: 'keys_unsupported' });
      }
      const totalPages = Math.ceil(total / pageSize);
      if (totalPages > KEYS_MAX_PAGES) {
        throw new ApiError('keys_incomplete', 'New API has too many key pages to read safely.', { reason: 'keys_incomplete' });
      }
      expectedTotal = total;
      rawItems.push(...firstRes.data.items);
      const startPage = Number.isInteger(firstRes.data.page) && firstRes.data.page >= 1 ? firstRes.data.page + 1 : 2;
      for (let page = startPage; rawItems.length < total && page <= KEYS_MAX_PAGES; page++) {
        const res = await requestWithSession(current, NEWAPI_TOKEN_PATH, { ...scoped, format: 'newapi', query: { p: page, size: pageSize } });
        current = res.auth;
        if (!isObject(res.data) || !Array.isArray(res.data.items)) {
          throw new ApiError('keys_incomplete', 'New API key listing changed while it was read.', { reason: 'keys_incomplete' });
        }
        if (res.data.total !== total) {
          throw new ApiError('keys_incomplete', 'New API key listing changed while it was read.', { reason: 'keys_incomplete' });
        }
        if (!res.data.items.length) break;
        rawItems.push(...res.data.items);
      }
    } else {
      throw new ApiError('keys_unsupported', 'New API returned an unsupported key list.', { reason: 'keys_unsupported' });
    }
  } catch (error) {
    if (error instanceof ApiError && ['keys_unsupported', 'keys_incomplete'].includes(error.code)) throw error;
    throw keysError(error);
  }
  if (expectedTotal !== null && rawItems.length !== expectedTotal) {
    throw new ApiError('keys_incomplete', 'New API key listing was incomplete.', { reason: 'keys_incomplete' });
  }
  // Reveal masked raw keys only for active, non-expired, non-exhausted tokens.
  const toReveal = [];
  const items = rawItems.map((entry) => (isObject(entry) ? { ...entry } : entry));
  for (const item of items) {
    if (!isObject(item)) continue;
    const pre = parseNewApiKeyItem(item, quotaPerUnit);
    if (pre && pre.unavailable === 'masked') toReveal.push(item);
  }
  if (toReveal.length) {
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= toReveal.length) return;
        const item = toReveal[idx];
        try {
          const revealed = await requestWithSession(current, `/api/token/${String(item.id)}/key`, {
            ...scoped, method: 'POST', format: 'newapi',
          });
          const secret = isObject(revealed.data) ? revealed.data.key : typeof revealed.data === 'string' ? revealed.data : '';
          if (nonEmpty(secret)) item.key = secret;
        } catch (error) {
          if (signal?.aborted) throw error;
          // Leave key masked so the caller treats this snapshot as partial rather than dropping keys.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, toReveal.length) }, worker));
  }
  const parsed = items.map((item) => parseNewApiKeyItem(item, quotaPerUnit)).filter(Boolean);
  const ids = new Set();
  let duplicate = false;
  for (const key of parsed) {
    const id = String(key.id);
    if (ids.has(id)) duplicate = true;
    ids.add(id);
  }
  const keys = parsed.sort(compareKeyItems);
  const result = { keys, auth: current, total: expectedTotal ?? keys.length };
  Object.defineProperty(result, 'valid', { value: parsed.length === items.length && !duplicate, enumerable: false });
  return result;
}

export async function readKeyList(auth, opts = {}) {
  if (isNewApiAuth(auth)) return readNewApiKeyList(auth, opts);
  const signal = withBudget(opts.signal, KEYS_BUDGET), scoped = { ...opts, signal };
  let current = auth, first = null;
  const items = [];
  try {
    for (let page = 1; page <= KEYS_MAX_PAGES; page++) {
      const result = await requestWithSession(current, KEYS_PATH, { ...scoped, query: { page, page_size: KEYS_PAGE_SIZE } });
      current = result.auth;
      const meta = keysPage(result.data, page);
      if (!meta) throw new ApiError('keys_unsupported', 'Sub2API returned an unsupported key list.', { reason: 'keys_unsupported' });
      if (!first) {
        first = meta;
        if (meta.pages > KEYS_MAX_PAGES) throw new ApiError('keys_incomplete', 'Sub2API has too many key pages to read safely.', { reason: 'keys_incomplete' });
      } else if (meta.total !== first.total || meta.pages !== first.pages || meta.pageSize !== first.pageSize) {
        throw new ApiError('keys_incomplete', 'Sub2API key listing changed while it was read.', { reason: 'keys_incomplete' });
      }
      items.push(...meta.items);
      if (page >= first.pages) break;
    }
  } catch (error) {
    if (error instanceof ApiError && ['keys_unsupported', 'keys_incomplete'].includes(error.code)) throw error;
    throw keysError(error);
  }
  if (!first || items.length !== first.total || first.pages > KEYS_MAX_PAGES) {
    throw new ApiError('keys_incomplete', 'Sub2API key listing was incomplete.', { reason: 'keys_incomplete' });
  }
  const parsed = items.map(parseKeyItem).filter(Boolean);
  const ids = new Set();
  let duplicate = false;
  for (const key of parsed) {
    const id = String(key.id);
    if (ids.has(id)) duplicate = true;
    ids.add(id);
  }
  const keys = parsed.sort(compareKeyItems);
  const result = { keys, auth: current, total: first.total };
  Object.defineProperty(result, 'valid', { value: parsed.length === items.length && !duplicate, enumerable: false });
  return result;
}

export async function readModelKey(auth, opts = {}) {
  const { keys } = await readKeyList(auth, opts);
  const valid = keys.filter((key) => key.usable);
  if (!valid.length) {
    throw new ApiError('no_valid_key', 'No usable Sub2API model API key was found; create or enable one on the site and try again.', { reason: 'no_valid_key' });
  }
  const selected = valid[0];
  return { key: selected.key, id: selected.id, name: selected.name, ...(selected.platform ? { platform: selected.platform } : {}) };
}

function groupsError(error) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 405 || error.reason === 'unsupported')) {
    return new ApiError('groups_unsupported', 'Sub2API group listing is not supported by this server.', { status: error.status, reason: 'unsupported' });
  }
  if (error instanceof ApiError && (error.status === 401 || error.code === 'session_expired' || error.code === 'credentials')) {
    return new ApiError('groups_unavailable', 'Sub2API sign-in expired while reading groups.', { status: 401, reason: 'credentials' });
  }
  return new ApiError('groups_unavailable', 'Sub2API groups could not be read.', { status: error?.status, reason: 'groups_unavailable' });
}

function inferNewApiModelProtocol(modelName, endpointTypes) {
  const bare = String(modelName ?? '').trim().toLowerCase().split('/').pop() || '';
  const eps = new Set(
    (Array.isArray(endpointTypes) ? endpointTypes : [])
      .filter((ep) => typeof ep === 'string')
      .map((ep) => ep.trim().toLowerCase()),
  );
  const isImage = /(?:gpt-image|chatgpt-image|dall-e|imagen|imagine|flux|seedream|cogview|sdxl|wanx|wan2|kolors|hidream|qwen-image)/.test(bare);
  if (bare.startsWith('claude') && eps.has('anthropic')) return 'anthropic';
  if (bare.startsWith('gemini') && eps.has('gemini')) return 'gemini';
  if (!isImage && /^(?:gpt-|o1(?:$|-)|o3(?:$|-)|o4(?:$|-)|codex|grok)/.test(bare) && eps.has('openai-response')) return 'responses';
  if (eps.has('openai')) return 'chat';
  if (eps.has('anthropic')) return 'anthropic';
  if (eps.has('gemini')) return 'gemini';
  if (eps.has('openai-response')) return 'responses';
  return 'chat';
}

function inferNewApiGroupPlatform(entries) {
  if (!Array.isArray(entries) || !entries.length) return {};
  const protoCounts = new Map();
  let allSupportOpenAiChat = true;
  let allOpenAiImages = true;
  for (const { modelName, endpointTypes } of entries) {
    const eps = new Set(
      (Array.isArray(endpointTypes) ? endpointTypes : [])
        .filter((ep) => typeof ep === 'string')
        .map((ep) => ep.trim().toLowerCase()),
    );
    if (!eps.has('openai')) allSupportOpenAiChat = false;
    const bare = String(modelName ?? '').trim().toLowerCase().split('/').pop() || '';
    if (!/(?:gpt-image|chatgpt-image|dall-e)/.test(bare)) allOpenAiImages = false;
    const proto = inferNewApiModelProtocol(modelName, endpointTypes);
    protoCounts.set(proto, (protoCounts.get(proto) || 0) + 1);
  }
  const ordered = [...protoCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([proto]) => proto);
  if (ordered.length === 1) {
    const only = ordered[0];
    if (only === 'anthropic') return { platform: 'anthropic', protocols: ['anthropic'] };
    if (only === 'gemini') return { platform: 'gemini', protocols: ['gemini'] };
    if (only === 'responses') {
      return { platform: 'openai', protocols: allSupportOpenAiChat ? ['responses', 'chat'] : ['responses'] };
    }
    if (allOpenAiImages) return { platform: 'openai', protocols: ['chat'] };
    return { platform: 'openai-compatible', protocols: ['chat'] };
  }
  return { platform: 'newapi', protocols: ordered };
}

/** Read New API user groups and enrich each group with protocols inferred from /api/pricing. */
async function readNewApiAvailableGroups(auth, opts = {}) {
  const signal = withBudget(opts.signal, GROUPS_BUDGET), scoped = { ...opts, signal };
  let result;
  try {
    result = await requestWithSession(auth, NEWAPI_GROUPS_PATH, { ...scoped, format: 'newapi' });
  } catch (error) {
    throw groupsError(error);
  }
  const raw = result.data;
  const byId = new Map();
  if (isObject(raw)) {
    for (const [key, val] of Object.entries(raw)) {
      const id = safeGroupId(key);
      if (id === null) continue;
      const info = isObject(val) ? val : {};
      const rateMultiplier = parseRateMultiplier(info.ratio, info.rate_multiplier, info.multiplier);
      byId.set(String(id), {
        id,
        name: safeLabel(key, 80) || String(id),
        ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
      });
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = safeGroupId(isObject(item) ? item.id ?? item.name : item);
      if (id === null) continue;
      const rateMultiplier = isObject(item) ? parseRateMultiplier(item.ratio, item.rate_multiplier, item.multiplier) : undefined;
      byId.set(String(id), {
        id,
        name: safeLabel(isObject(item) ? item.name ?? String(id) : String(id), 80) || String(id),
        ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
      });
    }
  } else {
    throw new ApiError('groups_unsupported', 'New API returned an unsupported group list.', { reason: 'groups_unsupported' });
  }
  // Best-effort /api/pricing lookup to infer native protocol endpoints per group.
  try {
    const pricing = await requestWithSession(result.auth, NEWAPI_PRICING_PATH, {
      ...scoped, format: 'newapi', fullEnvelope: true,
    });
    const envelope = pricing.data;
    const pricingItems = Array.isArray(envelope?.data) ? envelope.data : [];
    const groupModels = new Map();
    for (const item of pricingItems) {
      if (!isObject(item) || !nonEmpty(item.model_name) || !Array.isArray(item.enable_groups)) continue;
      const endpointTypes = Array.isArray(item.supported_endpoint_types) ? item.supported_endpoint_types : [];
      for (const grp of item.enable_groups) {
        const gid = safeGroupId(grp);
        if (gid === null) continue;
        const key = String(gid);
        if (!groupModels.has(key)) groupModels.set(key, []);
        groupModels.get(key).push({ modelName: item.model_name, endpointTypes });
      }
    }
    if (isObject(envelope?.group_ratio)) {
      for (const [grp, ratio] of Object.entries(envelope.group_ratio)) {
        const gid = safeGroupId(grp);
        if (gid === null) continue;
        const entry = byId.get(String(gid));
        const rate = parseRateMultiplier(ratio);
        if (entry && entry.rateMultiplier === undefined && rate !== undefined) entry.rateMultiplier = rate;
      }
    }
    for (const [key, entry] of byId) {
      const inferred = inferNewApiGroupPlatform(groupModels.get(key));
      if (inferred.platform) entry.platform = inferred.platform;
      if (inferred.protocols) entry.protocols = inferred.protocols;
    }
  } catch {}
  const groups = [...byId.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return { groups, auth: result.auth };
}

export async function readAvailableGroups(auth, opts = {}) {
  if (isNewApiAuth(auth)) return readNewApiAvailableGroups(auth, opts);
  const signal = withBudget(opts.signal, GROUPS_BUDGET), scoped = { ...opts, signal };
  let result;
  try { result = await requestWithSession(auth, GROUPS_PATH, scoped); } catch (error) { throw groupsError(error); }
  const list = groupList(result.data);
  if (!list) throw new ApiError('groups_unsupported', 'Sub2API returned an unsupported group list.', { reason: 'groups_unsupported' });
  const byId = new Map();
  for (const item of list) {
    const group = groupValue(item);
    if (group && !byId.has(String(group.id))) byId.set(String(group.id), group);
  }
  const groups = [...byId.values()].sort((a, b) => {
    const an = Number(a.id), bn = Number(b.id);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return String(a.id).localeCompare(String(b.id));
  });
  return { groups, auth: result.auth };
}

export async function createApiKey(auth, input, opts = {}) {
  const name = keyName(input?.name);
  const signal = withBudget(opts.signal, MUTATION_BUDGET), scoped = { ...opts, signal };
  if (isNewApiAuth(auth)) {
    const group = safeGroupId(input?.groupId);
    if (group === null) throw new ApiError('invalid_group', 'The group selection is invalid.', { reason: 'invalid_group' });
    const result = await authenticatedRequest(auth, NEWAPI_TOKEN_PATH, {
      ...scoped,
      method: 'POST',
      format: 'newapi',
      body: {
        name,
        expired_time: -1,
        remain_quota: 0,
        unlimited_quota: true,
        group: String(group),
        model_limits_enabled: false,
        model_limits: '',
        allow_ips: '',
      },
      allowEmpty: true,
      noReplay: true,
    });
    return { data: result.data, auth: result.auth, name, groupId: String(group) };
  }
  const groupId = groupKeyId(input?.groupId);
  const result = await authenticatedRequest(auth, KEYS_PATH, {
    ...scoped, method: 'POST', body: { name, group_id: groupId }, allowEmpty: true, noReplay: true,
  });
  return { data: result.data, auth: result.auth, name, groupId };
}

export async function deleteApiKey(auth, id, opts = {}) {
  const keyId = safeKeyId(id);
  if (keyId === null) throw new ApiError('invalid_key_id', 'The selected API key is invalid.', { reason: 'invalid_key_id' });
  const signal = withBudget(opts.signal, MUTATION_BUDGET), scoped = { ...opts, signal };
  if (isNewApiAuth(auth)) {
    const result = await authenticatedRequest(auth, `/api/token/${String(keyId)}`, {
      ...scoped, method: 'DELETE', format: 'newapi', allowEmpty: true, noReplay: true,
    });
    return { data: result.data, auth: result.auth };
  }
  const result = await authenticatedRequest(auth, `${KEYS_PATH}/${String(keyId)}`, {
    ...scoped, method: 'DELETE', allowEmpty: true, noReplay: true,
  });
  return { data: result.data, auth: result.auth };
}

export function isAmbiguousMutation(error) {
  return ambiguousMutation(error);
}

export function savedApiKeys(auth, limit = MAX_SAVED_KEYS) {
  const source = authField(auth, 'apiKeys');
  const activeKey = typeof auth?.key === 'string' ? auth.key.trim() : '';
  const validActiveKey = activeKey && !/\s|[*<>]/.test(activeKey) && !/\.{3,}|…/.test(activeKey);
  const activeId = safeKeyId(authField(auth, 'apiKeyId'));
  const activePlatform = authField(auth, 'apiPlatform');
  const records = [];
  if (Array.isArray(source)) {
    for (const item of source) {
      if (!isObject(item)) continue;
      if (item.usable === false) continue;
      const id = safeKeyId(item.id);
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      if (id === null || !key || key !== item.key || /\s|[*<>]/.test(key) || /\.{3,}|…/.test(key)) continue;
      if (item.expiresAt !== undefined && item.expiresAt !== null) {
        const expiry = timestamp(item.expiresAt);
        if (!Number.isFinite(expiry) || expiry <= Date.now()) continue;
      }
      if (item.unlimited === false && item.remaining === 0) continue;
      const rateMultiplier = parseRateMultiplier(item.rateMultiplier, item.rate_multiplier);
      const protocols = sanitizeProtocols(item.protocols);
      const groupId = safeGroupId(item.groupId);
      const record = {
        id, key,
        usable: true,
        active: activeId !== null && String(activeId) === String(id),
        unlimited: item.unlimited === true,
        remaining: typeof item.remaining === 'number' && Number.isFinite(item.remaining) && item.remaining > 0 ? item.remaining : 0,
        ...(nonEmpty(item.platform) ? { platform: safeLabel(item.platform, 40) } : {}),
        ...(protocols ? { protocols } : {}),
        ...(groupId !== null ? { groupId } : {}),
        ...(nonEmpty(item.groupName) ? { groupName: safeLabel(item.groupName, 80) } : {}),
        ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
        ...(item.expiresAt !== undefined ? { expiresAt: item.expiresAt } : {}),
      };
      records.push(record);
    }
  }
  if (!Array.isArray(source) && validActiveKey && !records.some((record) => record.key === activeKey)) {
    records.unshift({
      id: activeId ?? 'active', key: activeKey, name: '', active: true, usable: true, unlimited: true, remaining: 0,
      ...(nonEmpty(activePlatform) ? { platform: safeLabel(activePlatform, 40) } : {}),
    });
  }
  const seen = new Set(), unique = [];
  for (const record of records) {
    const idKey = String(record.id), keyKey = record.key;
    if (seen.has(`id:${idKey}`) || seen.has(`key:${keyKey}`)) continue;
    seen.add(`id:${idKey}`); seen.add(`key:${keyKey}`);
    unique.push(record);
    if (unique.length >= limit) break;
  }
  unique.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || compareKeys(a, b));
  return unique;
}

export function savedKeyRecords(keys, activeId) {
  const ordered = keys.slice().sort((a, b) => {
    const aa = activeId !== undefined && String(activeId) === String(a.id) ? 1 : 0;
    const bb = activeId !== undefined && String(activeId) === String(b.id) ? 1 : 0;
    return bb - aa;
  });
  return ordered.slice(0, MAX_SAVED_KEYS).map((key) => {
    const rateMultiplier = parseRateMultiplier(key.rateMultiplier, key.rate_multiplier);
    const protocols = sanitizeProtocols(key.protocols);
    return {
      id: key.id, key: key.key,
      ...(key.platform ? { platform: key.platform } : {}),
      ...(protocols ? { protocols } : {}),
      ...(key.groupId !== undefined ? { groupId: key.groupId } : {}),
      ...(key.groupName ? { groupName: key.groupName } : {}),
      ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
      unlimited: Boolean(key.unlimited), remaining: key.remaining,
      ...(key.expiresAt !== undefined ? { expiresAt: key.expiresAt } : {}),
      ...(activeId !== undefined && String(activeId) === String(key.id) ? { active: true } : {}),
    };
  });
}

function checkinStatus(data) {
  if (!isObject(data) || typeof data.enabled !== 'boolean' || typeof data.checked_in_today !== 'boolean') return null;
  const min = data.reward_min, max = data.reward_max;
  if (typeof min !== 'number' || !Number.isFinite(min) || min < 0) return null;
  if (typeof max !== 'number' || !Number.isFinite(max) || max < min) return null;
  return { ...data, doneFirst: false };
}
function siteCheckinStatus(data) {
  if (!isObject(data) || typeof data.checked_in !== 'boolean') return null;
  const reward = data.reward;
  if (typeof reward !== 'number' || !Number.isFinite(reward) || reward < 0) return null;
  return {
    enabled: reward > 0,
    checked_in_today: data.checked_in,
    reward_amount: data.checked_in === true ? reward : undefined,
    doneFirst: true
  };
}
const creditValue = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const withCredit = (result, credit) => credit === undefined ? result : { ...result, credit };
const expiredSession = (error) => error instanceof ApiError &&
  (error.code === 'session_expired' || error.code === 'credentials' || error.status === 401);
function checkinFailure(error, phase) {
  const err = error instanceof ApiError ? error : new ApiError('transient', 'Check-in failed.', { reason: 'unknown' });
  if (expiredSession(err)) return { outcome: 'failed', message: 'Sign-in expired; update the account session.', signIn: 'expired' };
  if (err.code === 'captcha_required' || err.reason === 'captcha') return { outcome: 'captcha', message: 'Check-in requires a captcha, which is not supported here.' };
  if (err.code === 'two_factor_required' || err.reason === 'two_factor') return { outcome: 'failed', message: 'Two-factor authentication is required; update the account session.', signIn: 'expired' };
  if (err.reason === 'rate_limit' || err.status === 429) return { outcome: 'failed', message: 'Too many check-in requests; try again later.' };
  if (err.reason === 'disabled' || err.status === 403 || err.reason === 'forbidden') return { outcome: 'ineligible', message: 'Daily check-in is not available for this account.' };
  if (phase === 'status' && err.code === 'invalid_response') return { outcome: 'failed', message: 'Check-in status could not be read from this site.' };
  if (err.status === 404 || err.status === 405 || err.reason === 'unsupported') return { outcome: 'ineligible', message: 'Check-in is not supported by this site.' };
  if (['network', 'timeout', 'redirect', 'transient'].includes(err.code) || err.status >= 500) return { outcome: 'failed', message: 'Check-in could not be completed due to a server or network problem.' };
  return { outcome: 'failed', message: 'Check-in was not completed.' };
}
function ambiguousMutation(error) {
  return error instanceof ApiError && Boolean(error.status >= 500 || ['network', 'timeout', 'redirect'].includes(error.code) || ((error.code === 'invalid_response' || error.code === 'body_too_large') && error.status >= 200));
}
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
function claimData(data) {
  if (!isObject(data)) return null;
  const reward = data.reward_amount;
  if (typeof reward !== 'number' || !Number.isFinite(reward) || reward < 0) return null;
  if (typeof data.new_balance !== 'number' || !Number.isFinite(data.new_balance)) return null;
  if (typeof data.checked_in_at !== 'string' || !RFC3339.test(data.checked_in_at) || !Number.isFinite(Date.parse(data.checked_in_at))) return null;
  if (typeof data.message !== 'string' || !data.message.trim()) return null;
  return { reward };
}
function siteClaimData(data) {
  if (!isObject(data) || typeof data.checked_in !== 'boolean' || data.checked_in !== true) return null;
  const reward = data.reward;
  if (typeof reward !== 'number' || !Number.isFinite(reward) || reward < 0) return null;
  return { reward };
}
const PRO_CHECKIN = { path: CHECKIN_STATUS_PATH, parseStatus: checkinStatus, parseClaim: claimData };
const SITE_CHECKIN = { path: CHECKIN_PATH, parseStatus: siteCheckinStatus, parseClaim: siteClaimData };
const statusUnsupported = (error) => error instanceof ApiError && (error.status === 404 || error.status === 405);
async function readCheckinStatus(auth, opts) {
  let current;
  try { current = await ensureSession(auth, opts); } catch (error) { return { failure: checkinFailure(error, 'status') }; }
  const trackedOpts = {
    ...opts,
    async save(updated) {
      current = updated;
      await opts.save?.(updated);
    },
  };
  try {
    const result = await authenticatedRequest(current, CHECKIN_STATUS_PATH, trackedOpts);
    current = result.auth;
    const status = checkinStatus(result.data);
    return status
      ? { source: PRO_CHECKIN, status, auth: result.auth }
      : { failure: { outcome: 'failed', message: 'Check-in status was malformed.' } };
  } catch (error) {
    if (!statusUnsupported(error)) return { failure: checkinFailure(error, 'status') };
  }
  try {
    const result = await authenticatedRequest(current, CHECKIN_PATH, trackedOpts);
    current = result.auth;
    const status = siteCheckinStatus(result.data);
    return status
      ? { source: SITE_CHECKIN, status, auth: result.auth }
      : { failure: { outcome: 'failed', message: 'Check-in status was malformed.' } };
  } catch (error) {
    return { failure: checkinFailure(error, 'status') };
  }
}
async function rereadCheckin(auth, opts, source) {
  let data;
  try { data = (await authenticatedRequest(auth, source.path, opts)).data; } catch { return null; }
  const status = source.parseStatus(data);
  if (!status || status.checked_in_today !== true) return null;
  return withCredit({ outcome: 'done', message: 'Check-in completed; the server shows today as already signed in.' }, creditValue(status.reward_amount));
}
const doneFromStatus = (status) => withCredit({ outcome: 'done', message: 'Already checked in today.' }, creditValue(status.reward_amount));
async function checkinNewApiOnce(auth, scoped) {
  const quotaPerUnit = validQuotaPerUnit(authField(auth, 'quotaPerUnit'));
  let statusChecked = false;
  try {
    const res = await authenticatedRequest(auth, NEWAPI_CHECKIN_PATH, { ...scoped, format: 'newapi' });
    const data = res.data;
    const stats = isObject(data?.stats) ? data.stats : isObject(data) ? data : null;
    if (stats?.checked_in_today === true || stats?.checked_in === true) {
      return { outcome: 'done', message: 'Already checked in today.' };
    }
    statusChecked = true;
  } catch (error) {
    if (error instanceof ApiError && error.reason === 'disabled') {
      return { outcome: 'ineligible', message: 'Daily check-in is disabled for this account.' };
    }
    if (error instanceof ApiError && error.reason === 'already_done') {
      return { outcome: 'done', message: 'Already checked in today.' };
    }
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
      // Older New API versions may only expose POST /api/user/checkin; verify status flag before POSTing.
      try {
        const site = normalizeSite(credentials(auth).site);
        const statusData = await request(site, NEWAPI_STATUS_PATH, { ...scoped, format: 'newapi' });
        if (!isObject(statusData) || statusData.checkin_enabled !== true) {
          return { outcome: 'ineligible', message: 'Daily check-in is disabled for this account.' };
        }
        statusChecked = true;
      } catch (statusErr) {
        return checkinFailure(statusErr, 'status');
      }
    } else {
      return checkinFailure(error, 'status');
    }
  }
  if (!statusChecked) return { outcome: 'failed', message: 'Check-in status could not be read from this site.' };
  let response;
  try {
    response = await authenticatedRequest(auth, NEWAPI_CHECKIN_PATH, {
      ...scoped, method: 'POST', format: 'newapi', body: {},
    });
  } catch (error) {
    if (error instanceof ApiError && (error.reason === 'already_done' || error.status === 409)) {
      return { outcome: 'done', message: 'Already checked in today.' };
    }
    if (error instanceof ApiError && error.reason === 'disabled') {
      return { outcome: 'ineligible', message: 'Daily check-in is disabled for this account.' };
    }
    return checkinFailure(error, 'claim');
  }
  const data = response.data;
  const rawQuota = typeof data === 'number'
    ? data
    : isObject(data)
      ? [data.quota_awarded, data.quota, data.reward_quota, data.reward].find((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      : undefined;
  const credit = rawQuota !== undefined ? Number((rawQuota / quotaPerUnit).toFixed(4)) : undefined;
  return withCredit({ outcome: 'claimed', message: 'Check-in claimed.' }, credit);
}

export async function checkinOnce(auth, opts = {}) {
  const signal = withBudget(opts.signal, CHECKIN_BUDGET), scoped = { ...opts, signal };
  if (isNewApiAuth(auth)) return checkinNewApiOnce(auth, scoped);
  const read = await readCheckinStatus(auth, scoped);
  if (read.failure) return read.failure;
  const { source, status } = read;
  let current = read.auth;
  if (status.checked_in_today === true && status.doneFirst === true) return doneFromStatus(status);
  if (status.enabled !== true) return { outcome: 'ineligible', message: 'Daily check-in is disabled for this account.' };
  if (status.checked_in_today === true) return doneFromStatus(status);
  let response;
  const postOpts = {
    ...scoped,
    method: 'POST',
    body: undefined,
    async save(updated) {
      current = updated;
      await scoped.save?.(updated);
    },
  };
  try { response = await authenticatedRequest(current, CHECKIN_PATH, postOpts); } catch (error) {
    if (error instanceof ApiError && error.status === 409 && error.serverCode === 409 && error.reason === 'already_done') {
      return { outcome: 'done', message: 'Already checked in today.' };
    }
    const failed = checkinFailure(error, 'claim');
    if (!ambiguousMutation(error) || failed.signIn) return failed;
    return await rereadCheckin(current, scoped, source) || { outcome: 'failed', message: 'Check-in could not be confirmed.' };
  }
  const claimed = source.parseClaim(response.data);
  if (claimed) return { outcome: 'claimed', credit: claimed.reward, message: 'Check-in claimed.' };
  return await rereadCheckin(response.auth, scoped, source) || { outcome: 'failed', message: 'Check-in was not confirmed by the server.' };
}
function usageError(error) {
  const err = error instanceof ApiError ? error : null;
  if (!err) return { error: 'The account request failed.', windows: [] };
  if (err.code === 'captcha_required') return { error: 'Sign-in requires a captcha; update the account session.', windows: [] };
  if (err.code === 'two_factor_required') return { error: 'Sign-in requires two-factor authentication; update the account session.', windows: [], signIn: 'expired' };
  if (err.code === 'session_expired' || err.code === 'credentials' || err.status === 401) return { error: 'Sign-in is required.', windows: [], signIn: 'expired' };
  return { error: err.message, windows: [] };
}
async function usageNewApiOnce(auth, scoped) {
  let data;
  try {
    data = (await authenticatedRequest(auth, NEWAPI_SELF_PATH, { ...scoped, format: 'newapi' })).data;
  } catch (error) {
    return usageError(error);
  }
  if (!isObject(data)) return { error: 'The account response was invalid.', windows: [] };
  const quota = data.quota;
  if (typeof quota !== 'number' || !Number.isFinite(quota)) return { error: 'Wallet balance is unavailable.', windows: [] };
  let quotaPerUnit = authField(auth, 'quotaPerUnit');
  if (!(typeof quotaPerUnit === 'number' && Number.isFinite(quotaPerUnit) && quotaPerUnit > 0)) {
    try {
      const site = normalizeSite(credentials(auth).site);
      const statusData = await request(site, NEWAPI_STATUS_PATH, { ...scoped, format: 'newapi' });
      if (isObject(statusData)) quotaPerUnit = validQuotaPerUnit(statusData.quota_per_unit);
    } catch {}
  }
  const divisor = validQuotaPerUnit(quotaPerUnit);
  const balance = quota / divisor;
  const user = [data.username, data.display_name, data.email, authField(auth, 'loginEmail'), authField(auth, 'email')].find(nonEmpty);
  if (!user) return { error: 'The account identity is unavailable.', windows: [] };
  return { user, balance: `$${balance.toFixed(2)}`, windows: [] };
}

export async function usageOnce(auth, opts = {}) {
  const signal = withBudget(opts.signal, USAGE_BUDGET), scoped = { ...opts, signal };
  if (isNewApiAuth(auth)) return usageNewApiOnce(auth, scoped);
  let data;
  try { data = (await authenticatedRequest(auth, ME_PATH, scoped)).data; } catch (error) { return usageError(error); }
  if (!isObject(data)) return { error: 'The account response was invalid.', windows: [] };
  const balance = data.balance;
  if (typeof balance !== 'number' || !Number.isFinite(balance)) return { error: 'Wallet balance is unavailable.', windows: [] };
  const user = [data.username, data.email, authField(auth, 'loginEmail'), authField(auth, 'email')].find(nonEmpty);
  if (!user) return { error: 'The account identity is unavailable.', windows: [] };
  return { user, balance: `$${balance.toFixed(2)}`, windows: [] };
}

export async function keyUsageOnce(auth, opts = {}) {
  const signal = withBudget(opts.signal, USAGE_BUDGET);
  const rawSite = authField(auth, 'site');
  const keys = savedApiKeys(auth);
  const token = keys.find((item) => item.usable && nonEmpty(item.key))?.key || (nonEmpty(auth?.key) ? auth.key : '');
  const user = [authField(auth, 'loginEmail'), authField(auth, 'email')].find(nonEmpty);
  if (!nonEmpty(rawSite) || !token) return { error: 'Wallet balance is unavailable.', windows: [] };
  let site;
  try { site = normalizeSite(rawSite); } catch { return { error: 'Wallet balance is unavailable.', windows: [] }; }
  if (isNewApiAuth(auth)) {
    try {
      const sub = await request(site, '/v1/dashboard/billing/subscription', { fetchImpl: opts.fetchImpl, signal, timeoutMs: opts.timeoutMs, token, format: 'raw' });
      const limit = typeof sub?.hard_limit_usd === 'number' && Number.isFinite(sub.hard_limit_usd) ? sub.hard_limit_usd : undefined;
      if (limit === undefined || limit >= 1e7) return { error: 'Wallet balance is unavailable.', windows: [] };
      const usage = await request(site, '/v1/dashboard/billing/usage', { fetchImpl: opts.fetchImpl, signal, timeoutMs: opts.timeoutMs, token, format: 'raw' });
      const usedUsd = typeof usage?.total_usage === 'number' && Number.isFinite(usage.total_usage) ? usage.total_usage / 100 : 0;
      const remaining = Math.max(0, limit - usedUsd);
      return { ...(user ? { user } : {}), balance: `$${remaining.toFixed(2)}`, windows: [] };
    } catch (error) {
      return { error: error instanceof ApiError ? error.message : 'Wallet balance is unavailable.', windows: [] };
    }
  }
  let data;
  try { data = await request(site, '/v1/usage', { fetchImpl: opts.fetchImpl, signal, timeoutMs: opts.timeoutMs, token, format: 'raw' }); }
  catch (error) { return { error: error instanceof ApiError ? error.message : 'Wallet balance is unavailable.', windows: [] }; }
  const payload = isObject(data?.data) ? data.data : data;
  const remaining = [payload?.remaining, payload?.balance].find((value) => typeof value === 'number' && Number.isFinite(value));
  if (remaining === undefined) return { error: 'Wallet balance is unavailable.', windows: [] };
  return { ...(user ? { user } : {}), balance: `$${remaining.toFixed(2)}`, windows: [] };
}

export function parsePaymentRechargeRate(data) {
  if (!isObject(data)) return { ok: false, reason: 'missing_multiplier' };
  const containers = [data, data.config, data.payment, data.settings].filter(isObject);
  const disabled = containers.some((c) => c.enabled === false || c.payment_enabled === false || c.recharge_enabled === false);
  if (disabled) return { ok: false, reason: 'payment_disabled' };
  let currency = '';
  for (const c of containers) {
    for (const key of ['currency', 'default_currency', 'payment_currency', 'fiat_currency']) {
      const val = typeof c[key] === 'string' ? c[key].trim().toUpperCase() : '';
      if (/^[A-Z]{3,5}$/.test(val)) {
        currency = val;
        break;
      }
    }
    if (currency) break;
  }
  for (const c of containers) {
    for (const key of ['balance_recharge_multiplier', 'balanceRechargeMultiplier', 'recharge_multiplier', 'rechargeMultiplier']) {
      const raw = c[key];
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : NaN;
      if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) continue;
      const topUpRate = Number((1 / n).toFixed(4));
      const multiplier = Number(n.toFixed(6));
      if (!(topUpRate > 0 && topUpRate <= 1000)) {
        return { ok: false, reason: 'out_of_range', multiplier };
      }
      return {
        ok: true,
        multiplier,
        topUpRate,
        ...(currency ? { currency } : {}),
      };
    }
  }
  return { ok: false, reason: 'missing_multiplier' };
}

export async function readSiteRechargeRate(siteOrAuth, opts = {}) {
  if (isObject(siteOrAuth) && isNewApiAuth(siteOrAuth)) {
    return { ok: false, reason: 'unsupported', message: 'New API 站点暂不支持自动读取充值倍率，请手动填写。' };
  }
  const signal = withBudget(opts.signal, PAYMENT_BUDGET);
  const scoped = { ...opts, signal };
  let sawDisabled = false;
  let sawAuthExpired = false;
  let sawAuthRequired = false;
  let sawOutOfRange = false;
  let sawNetworkError = false;

  const tryEndpoint = async (runner, source) => {
    try {
      const data = await runner();
      const parsed = parsePaymentRechargeRate(data);
      if (parsed.ok) return { ...parsed, source };
      if (parsed.reason === 'payment_disabled') sawDisabled = true;
      else if (parsed.reason === 'out_of_range') sawOutOfRange = true;
      return null;
    } catch (error) {
      if (expiredSession(error)) {
        sawAuthExpired = true;
      } else if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.reason === 'forbidden')) {
        sawAuthRequired = true;
      } else if (error instanceof ApiError && (error.status === 404 || error.status === 405 || error.reason === 'unsupported' || error.code === 'invalid_response')) {
        // Unsupported or unpopulated endpoint — try next candidate
      } else {
        sawNetworkError = true;
      }
      return null;
    }
  };

  if (isObject(siteOrAuth)) {
    let current = siteOrAuth;
    const creds = credentials(current);
    const site = normalizeSite(creds.site);
    const authenticatedOpts = {
      ...scoped,
      /** Carry a rotation into the next payment endpoint even if the retried request failed. */
      async save(updated) {
        current = updated;
        await scoped.save?.(updated);
      },
    };
    const hitCheckout = await tryEndpoint(async () => {
      const res = await authenticatedRequest(current, PAYMENT_CHECKOUT_INFO_PATH, authenticatedOpts);
      current = res.auth;
      return res.data;
    }, 'checkout-info');
    if (hitCheckout) return hitCheckout;

    const hitConfig = await tryEndpoint(async () => {
      if (sawAuthExpired) return await request(site, PAYMENT_CONFIG_PATH, scoped);
      const res = await authenticatedRequest(current, PAYMENT_CONFIG_PATH, authenticatedOpts);
      current = res.auth;
      return res.data;
    }, 'payment-config');
    if (hitConfig) return hitConfig;

    const hitPublic = await tryEndpoint(() => request(site, PUBLIC_SETTINGS_PATH, scoped), 'public-settings');
    if (hitPublic) return hitPublic;
  } else {
    const site = normalizeSite(siteOrAuth);
    const hitConfig = await tryEndpoint(() => request(site, PAYMENT_CONFIG_PATH, scoped), 'payment-config');
    if (hitConfig) return hitConfig;

    const hitPublic = await tryEndpoint(() => request(site, PUBLIC_SETTINGS_PATH, scoped), 'public-settings');
    if (hitPublic) return hitPublic;
  }

  if (sawDisabled) {
    return { ok: false, reason: 'payment_disabled', message: '该站点未启用在线支付，请手动填写充值折扣。' };
  }
  if (sawAuthExpired) {
    return { ok: false, reason: 'sign_in_expired', message: '站点登录会话已过期，请重新登录后读取或手动填写充值折扣。' };
  }
  if (sawAuthRequired) {
    return { ok: false, reason: 'sign_in_required', message: '请先登录该站点账号以读取内置支付配置，或手动填写充值折扣。' };
  }
  if (sawOutOfRange) {
    return { ok: false, reason: 'out_of_range', message: '站点返回的充值倍率超出支持范围（0–1000），请手动填写充值折扣。' };
  }
  if (sawNetworkError) {
    return { ok: false, reason: 'network_error', message: '无法连接站点读取充值配置，请检查网络或手动填写。' };
  }
  return { ok: false, reason: 'unsupported', message: '站点未开放充值倍率配置接口（可能使用发卡或旧版本），请手动填写。' };
}
export function accountInfo(auth, name) {
  const creds = credentials(auth);
  const result = { id: ID, name: nonEmpty(name) ? name : (creds.username || creds.email || creds.site || 'Sub2API') };
  if (creds.site) result.site = creds.site;
  if (creds.email) result.email = creds.email;
  if (creds.username) result.username = creds.username;
  return result;
}

export function meta(auth, key) {
  return key === undefined ? accountInfo(auth) : authField(auth, key);
}
