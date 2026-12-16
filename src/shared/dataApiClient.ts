import axios from 'axios';

/**
 * 服务端数据接口客户端。
 *
 * 配置 quote-pulse.dataApiBaseUrl 后，需登录的掘金请求与东财资金流请求
 * 改由服务端完成（多 sessionId 轮询 + 限速 + 按天快照）；配置为空或服务
 * 不可用时调用方显示空态，插件不再扫码登录或直连兜底。
 *
 * 数据碰撞取数返回结构化 CollisionResult：区分未配置 / 密钥错 / 不可达 /
 * 无快照 / 响应异常，供面板给出对应引导，避免一律提示「请配置」。
 */

const TIMEOUT = 20000;

/** 碰撞取数失败原因（模板据此展示差异化空态） */
export type CollisionFailure =
  | 'unconfigured'
  | 'unauthorized'
  | 'unreachable'
  | 'no_data'
  | 'invalid_response';

export interface CollisionResult {
  ok: boolean;
  reason?: CollisionFailure;
  status?: number;
  data?: any;
}

/** 纯函数：仅接受 http(s) 字符串地址，去掉末尾斜杠；供单测覆盖 */
export function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const baseUrl = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(baseUrl) ? baseUrl : '';
}

function settings(): { baseUrl: string; apiKey: string } {
  try {
    // 延迟 require，便于在无 vscode 运行时的单测中加载本模块
    const vscode = require('vscode');
    const cfg = vscode.workspace.getConfiguration('quote-pulse');
    const rawKey = cfg.get('dataApiKey');
    const baseUrl = normalizeBaseUrl(cfg.get('dataApiBaseUrl'));
    const apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!baseUrl) return { baseUrl: '', apiKey: '' };
    return { baseUrl, apiKey };
  } catch (e) {
    return { baseUrl: '', apiKey: '' };
  }
}

function errMsg(e: any): string {
  if (!e) return String(e);
  if (typeof e === 'string') return e;
  return e.message || e.code || String(e);
}

/** 是否启用服务端取数 */
export function isEnabled(): boolean {
  return settings().baseUrl.length > 0;
}

/** 密钥掩码：只暴露首尾各 2 位，状态回显一律走这里 */
export function maskApiKey(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  if (value.length <= 4) return '*'.repeat(value.length);
  return value.slice(0, 2) + '*'.repeat(value.length - 4) + value.slice(-2);
}

export interface ApiKeyState {
  configured: boolean;
  masked: string;
  baseUrl: string;
  weak: boolean;
}

/** 面板状态回显：绝不包含密钥明文 */
export function getApiKeyState(): ApiKeyState {
  const { baseUrl, apiKey } = settings();
  return {
    configured: apiKey.length > 0,
    masked: maskApiKey(apiKey),
    baseUrl,
    weak: apiKey.length > 0 && apiKey.length < 16,
  };
}

/** 写入用户级配置（全局），返回是否成功；拒绝空白与超长值 */
export async function setApiKey(raw: unknown): Promise<{ ok: boolean; error?: string }> {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (key.length < 6 || key.length > 128) {
    return { ok: false, error: '密钥长度需在 6-128 位之间' };
  }
  if (/\s/.test(key)) return { ok: false, error: '密钥不能包含空白字符' };
  try {
    const vscode = require('vscode');
    await vscode.workspace
      .getConfiguration('quote-pulse')
      .update('dataApiKey', key, vscode.ConfigurationTarget.Global);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

function requestHeaders(apiKey: string): Record<string, string> {
  return { 'X-API-Key': apiKey, 'Content-Type': 'application/json' };
}

/** 服务端代发的掘金 POST，返回官网 data.data 载荷；失败返回 null 以便降级 */
export async function postLjgx(path: string, body: Record<string, any>): Promise<any> {
  const { baseUrl, apiKey } = settings();
  if (!baseUrl) return null;
  const safePath = String(path || '').replace(/^\/+/, '');
  try {
    const res = await axios.post(`${baseUrl}/api/v1/xxjwxc/${safePath}`, body, {
      headers: requestHeaders(apiKey),
      timeout: TIMEOUT,
      validateStatus: () => true,
    });
    if (!res || res.status >= 400 || !res.data) return null;
    if (res.data.success !== true) return null;
    return res.data.data;
  } catch (e) {
    console.error('[数据服务] 掘金请求失败', path, errMsg(e));
    return null;
  }
}

/** 服务端代发的免登录 GET，返回类 axios 响应结构，便于复用现有解析函数 */
export async function getPublic(
  url: string,
  params?: Record<string, any>
): Promise<{ status: number; data: any } | null> {
  const { baseUrl, apiKey } = settings();
  if (!baseUrl) return null;
  try {
    const res = await axios.get(`${baseUrl}/api/v1/proxy-get`, {
      params: { url, params: JSON.stringify(params || {}) },
      headers: requestHeaders(apiKey),
      timeout: TIMEOUT,
      validateStatus: () => true,
    });
    if (!res || res.status >= 400 || !res.data || res.data.success !== true) return null;
    return { status: 200, data: res.data.data };
  } catch (e) {
    console.error('[数据服务] 公开行情请求失败', url, errMsg(e));
    return null;
  }
}

/** 服务端预计算的数据碰撞结果（默认最新日期） */
export async function getCollision(days: number, date?: string): Promise<CollisionResult> {
  const { baseUrl, apiKey } = settings();
  if (!baseUrl) return { ok: false, reason: 'unconfigured' };
  try {
    const res = await axios.get(`${baseUrl}/api/v1/quant/collision`, {
      params: { days, ...(date ? { date } : {}) },
      headers: requestHeaders(apiKey),
      timeout: TIMEOUT,
      validateStatus: () => true,
    });
    if (!res) return { ok: false, reason: 'unreachable' };
    const status = typeof res.status === 'number' ? res.status : 0;
    // 401/403：API Key 缺失或错误，应提示核对密钥而不是地址
    if (status === 401 || status === 403) return { ok: false, reason: 'unauthorized', status };
    // 5xx / 无响应体：服务异常或网络层不可达
    if (status >= 400 || !res.data) return { ok: false, reason: 'unreachable', status };

    const body = res.data;
    if (body.success !== true) {
      // 服务端无当天快照：{success:false, data:null, error:'no_data'}
      const reason: CollisionFailure =
        body.error === 'no_data' || (body.data === null && !body.error)
          ? 'no_data'
          : 'invalid_response';
      return { ok: false, reason, status };
    }
    const payload = body.data;
    if (!payload || typeof payload !== 'object') {
      return { ok: false, reason: 'invalid_response', status };
    }
    // 快照日期/是否复用缓存随结果一起交给面板展示
    return {
      ok: true,
      status,
      data: {
        ...payload,
        dataDate: typeof body.dataDate === 'string' ? body.dataDate : '',
        stale: !!body.stale,
        updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : '',
        refreshHours: typeof body.refreshHours === 'number' ? body.refreshHours : 0,
      },
    };
  } catch (e) {
    console.error('[数据服务] 碰撞结果获取失败', errMsg(e));
    return { ok: false, reason: 'unreachable' };
  }
}

/**
 * 服务端单策略全量快照（用于「选中单一策略显示全部」）。
 * 走 /api/v1/quant/lq，返回该策略近 days 天的全部股票（按交易日分组），
 * 与碰撞结果不同：不做「命中>=2」过滤。
 */
export async function getStrategyLq(
  tag: string,
  days: number,
  date?: string
): Promise<CollisionResult> {
  const { baseUrl, apiKey } = settings();
  if (!baseUrl) return { ok: false, reason: 'unconfigured' };
  try {
    const res = await axios.get(`${baseUrl}/api/v1/quant/lq`, {
      params: { tag, days, ...(date ? { date } : {}) },
      headers: requestHeaders(apiKey),
      timeout: TIMEOUT,
      validateStatus: () => true,
    });
    if (!res) return { ok: false, reason: 'unreachable' };
    const status = typeof res.status === 'number' ? res.status : 0;
    if (status === 401 || status === 403) return { ok: false, reason: 'unauthorized', status };
    if (status >= 400 || !res.data) return { ok: false, reason: 'unreachable', status };

    const body = res.data;
    if (body.success !== true) {
      const reason: CollisionFailure =
        body.error === 'no_data' || (body.data === null && !body.error)
          ? 'no_data'
          : 'invalid_response';
      return { ok: false, reason, status };
    }
    let payload = body.data;
    // 兼容服务端历史快照形态：payload.groups 曾整体存为 {groups, hyTags, tsTags}
    if (
      payload &&
      typeof payload === 'object' &&
      payload.groups &&
      typeof payload.groups === 'object' &&
      !Array.isArray(payload.groups)
    ) {
      const legacy = payload.groups as any;
      payload = {
        ...payload,
        groups: Array.isArray(legacy.groups) ? legacy.groups : [],
        hyTags: Array.isArray(payload.hyTags)
          ? payload.hyTags
          : Array.isArray(legacy.hyTags)
            ? legacy.hyTags
            : [],
        tsTags: Array.isArray(payload.tsTags)
          ? payload.tsTags
          : Array.isArray(legacy.tsTags)
            ? legacy.tsTags
            : [],
      };
    }
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.groups)) {
      return { ok: false, reason: 'invalid_response', status };
    }
    return {
      ok: true,
      status,
      data: {
        ...payload,
        dataDate: typeof body.dataDate === 'string' ? body.dataDate : '',
        stale: !!body.stale,
        updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : '',
        refreshHours: typeof body.refreshHours === 'number' ? body.refreshHours : 0,
      },
    };
  } catch (e) {
    console.error('[数据服务] 单策略全量获取失败', errMsg(e));
    return { ok: false, reason: 'unreachable' };
  }
}
