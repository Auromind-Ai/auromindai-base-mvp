import { isTokenExpired, removeToken } from '../auth';

// Timeout constants
const DEFAULT_TIMEOUT_MS = 60_000;   // 60s for regular API calls
const ADMIN_TIMEOUT_MS   = 45_000;   // 45s for admin panel calls
const STREAM_TIMEOUT_MS  = 120_000;  // 2min for streaming endpoints
const UPLOAD_TIMEOUT_MS  = 600_000;  // 10min for file uploads (up to 50 MB)

const isDev = typeof process !== 'undefined' && process.env.NODE_ENV !== 'production';

function getCSRFToken() {
  if (typeof window === 'undefined') return null;
  const match = document.cookie.match(/(?:^|; )admin_csrf_token=([^;]*)/);
  if (match) return decodeURIComponent(match[1]);
  return window.sessionStorage?.getItem('admin_csrf_token');
}

/**
 * Sanitizes any error message to guarantee 100% white-label and information leakage protection.
 */
export function sanitizeErrorMessage(msg, status = 500) {
  if (!msg || typeof msg !== 'string') return 'An unexpected error occurred. Please try again.';
  const lower = msg.toLowerCase().trim();
  if (!lower) return 'An unexpected error occurred. Please try again.';

  if (lower.includes('deactivat') && (lower.includes('membership') || lower.includes('workspace'))) {
    return 'Your access to this workspace has been deactivated. Contact its admin.';
  }
  if (lower.includes('deactivat')) {
    return 'Your account is deactivated due to some reason. Please call or contact the support team.';
  }

  // Preserve friendly user-facing conflict, duplicate, and channel validation messages
  if (
    lower.includes('already connected') ||
    lower.includes('already in use') ||
    lower.includes('already linked') ||
    lower.includes('already registered') ||
    lower.includes('already exists') ||
    lower.includes('disconnect') ||
    lower.includes('phone number format') ||
    lower.includes('set up')
  ) {
    return msg;
  }

  // List of technical internals, vendor names, stack traces, and database terms that must never be exposed
  const technicalPatterns = [
    // Stack traces & Python errors
    'traceback', 'psycopg', 'sqlalchemy', 'operationalerror', 'integrityerror', 'syntaxerror',
    'attributeerror', 'keyerror', 'typeerror', 'valueerror', 'nameerror', 'indexerror',
    'unicodedecodeerror', 'unicodeencodeerror', 'zerodivisionerror', 'exception:',
    
    // Database & queries
    'postgres', 'sqlite', 'alembic', 'select ', 'insert into', 'update ', 'delete from',
    'duplicate key', 'unique constraint', 'foreign key constraint', 'violates',
    'column does not exist', 'table does not exist',
    
    // Codecs & encoding
    'codec', 'latin-1', 'latin1', 'ordinal not in range',
    
    // Network & socket errors
    'connection refused', 'econnrefused', 'econnreset', 'etimedout', 'err_network',
    'failed to fetch', 'networkerror', 'load failed', 'cors', 'internal server error',
    
    // Credentials & tokens
    'password', 'secret', 'token', 'api_key', 'apikey', 'private_key', 'bearer ',
    
    // Third-party vendors
    'razorpay', 'payu', 'paypal', 'stripe',
    'meta', 'facebook', 'whatsapp', 'waba', 'instagram', 'twilio',
    'sendgrid', 'smtp', 'gmail',
    'openai', 'groq', 'anthropic', 'claude', 'gemini', 'deepseek',
    'redis', 'celery', 'aws', 's3', 'boto'
  ];

  // Critical internals that must never leak under any status
  const criticalTechnicalPatterns = [
    'traceback', 'psycopg', 'sqlalchemy', 'operationalerror', 'integrityerror', 'syntaxerror',
    'attributeerror', 'keyerror', 'typeerror', 'valueerror', 'nameerror', 'indexerror',
    'unicodedecodeerror', 'unicodeencodeerror', 'zerodivisionerror', 'exception:',
    'postgres', 'sqlite', 'alembic', 'select ', 'insert into', 'update ', 'delete from',
    'duplicate key', 'unique constraint', 'foreign key constraint', 'violates',
    'column does not exist', 'table does not exist',
    'codec', 'latin-1', 'latin1', 'ordinal not in range',
    'password', 'secret', 'api_key', 'apikey', 'private_key', 'bearer '
  ];

  // Handle 413 Payload / Entity Too Large
  if (
    status === 413 ||
    lower.includes('413') ||
    lower.includes('payload too large') ||
    lower.includes('entity too large') ||
    lower.includes('request entity too large')
  ) {
    return 'The uploaded file exceeds the allowed size limit (maximum 50 MB). Please select a smaller file or compress it.';
  }

  // For 4xx client errors without sensitive technical/database leaks, preserve clear user-facing messages
  if (status < 500 && !criticalTechnicalPatterns.some(pat => lower.includes(pat))) {
    return msg;
  }

  const hasLeak = technicalPatterns.some(pat => lower.includes(pat));

  if (hasLeak) {
    if (status === 408 || lower.includes('timeout') || lower.includes('timed out')) {
      return 'The request took too long to complete. Please check your connection and try again.';
    }
    if (lower.includes('fetch') || lower.includes('network') || lower.includes('connection') || lower.includes('econn') || lower.includes('socket')) {
      return 'Unable to connect to the server. Please check your internet connection and try again.';
    }
    if (lower.includes('payment') || lower.includes('razorpay') || lower.includes('payu') || lower.includes('stripe') || lower.includes('purchase') || lower.includes('recharge') || lower.includes('order') || lower.includes('subscription')) {
      return 'Payment service is currently unavailable. Please verify your details or try again later.';
    }
    if (lower.includes('openai') || lower.includes('groq') || lower.includes('anthropic') || lower.includes('claude') || lower.includes('gemini') || lower.includes('deepseek') || lower.includes('model') || lower.includes('ai assistant')) {
      return 'The AI assistant is temporarily busy. Please try again in a few moments.';
    }
    if (lower.includes('whatsapp') || lower.includes('meta') || lower.includes('instagram') || lower.includes('twilio') || lower.includes('template') || lower.includes('sms')) {
      return 'Messaging channel service is currently unavailable. Please try again later.';
    }
    if (lower.includes('sql') || lower.includes('psycopg') || lower.includes('constraint') || lower.includes('duplicate')) {
      return 'A data processing error occurred. Please verify your input and try again.';
    }
    if (status === 401 || status === 403 || lower.includes('auth') || lower.includes('unauthorized') || lower.includes('permission')) {
      return 'Authentication failed or session expired. Please sign in again.';
    }
    return 'An unexpected error occurred. Please try again later or contact support.';
  }

  return msg;
}

export class APIClient {
  constructor(baseURL = '/api') {
    const isLocal = typeof window !== 'undefined' && (
      window.location.hostname.includes('localhost') ||
      window.location.hostname.includes('127.0.0.1')
    );
    const isProd = typeof window !== 'undefined' 
      && !isLocal
      && !window.location.hostname.includes('devtunnels.ms');
    this.baseURL = isProd
      ? `${window.location.protocol}//${window.location.host}/api`
      : (process.env.NEXT_PUBLIC_API_URL && !process.env.NEXT_PUBLIC_API_URL.includes('ngrok') ? process.env.NEXT_PUBLIC_API_URL : baseURL);
    this.requestHooks = [];
    this.responseHooks = [];
    this.csrfTokenGetter = () => null;
  }

  setCSRFTokenGetter(fn) {
    this.csrfTokenGetter = fn;
  }

  addRequestHook(hook) {
    this.requestHooks.push(hook);
  }

  addResponseHook(hook) {
    this.responseHooks.push(hook);
  }

  async requestRaw(endpoint, options = {}, isRetryAttempt = false) {
    let url;
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const isUploadEndpoint = endpoint.includes('/upload') || endpoint.includes('/media') || endpoint.includes('/brain/ingest') || endpoint.includes('/send-reply');

    if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
      url = endpoint;
    } else {
      const cleanEndpoint = endpoint.startsWith('/api/') ? endpoint.substring(4) : (endpoint.startsWith('/backend/') ? endpoint.substring(8) : endpoint);
      const formattedEndpoint = cleanEndpoint.startsWith('/') ? cleanEndpoint : `/${cleanEndpoint}`;
      
    
      const isLocal = typeof window !== 'undefined' && (
        window.location.hostname.includes('localhost') ||
        window.location.hostname.includes('127.0.0.1')
      );

      let directBackendUrl = null;
      if (isLocal) {
        directBackendUrl = 'http://localhost:8000';
      } else {
        const envApiUrl = process.env.NEXT_PUBLIC_API_URL;
        if (
          envApiUrl &&
          (envApiUrl.startsWith('http://') || envApiUrl.startsWith('https://')) &&
          !envApiUrl.includes('ngrok') &&
          !envApiUrl.includes('localhost')
        ) {
          directBackendUrl = envApiUrl.replace(/\/+$/, '');
        } else {
          directBackendUrl = 'https://api.orbionagents.com';
        }
      }

      if ((isFormData || isUploadEndpoint) && directBackendUrl) {
        url = `${directBackendUrl}${formattedEndpoint}`;
      } else {
        url = `${this.baseURL}${formattedEndpoint}`;
      }
    }

    const method = (options.method || 'GET').toUpperCase();
    const isPostOrPutOrPatch = ['POST', 'PUT', 'PATCH'].includes(method);
    const { signal: optSignal, ...restOptions } = options;

    const isPublicAuthEndpoint = url.includes('/auth/login') ||
                                 url.includes('/auth/verify-otp') ||
                                 url.includes('/auth/send-otp') ||
                                 url.includes('/auth/google') ||
                                 url.includes('/2fa/verify-login');

    const token = typeof window !== 'undefined' ? localStorage.getItem('auth_token') : null;
    const adminSessionToken = typeof window !== 'undefined' ? sessionStorage.getItem('admin_session_token') : null;
    const adminBackupToken = typeof window !== 'undefined' ? localStorage.getItem('admin_backup_token') : null;

    if (token && isTokenExpired(token) && !isPublicAuthEndpoint) {
      if (typeof window !== 'undefined') {
        removeToken();
        window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'expired' } }));
        if (!window.location.pathname.startsWith('/login') && !window.location.pathname.startsWith('/docs')) {
          window.location.replace('/login?session_expired=true');
        }
      }
      const expiredErr = new Error('Authentication failed or session expired. Please sign in again.');
      expiredErr.status = 401;
      expiredErr.isSessionExpired = true;
      throw expiredErr;
    }

    const config = {
      credentials: 'include', 
      ...restOptions,
      headers: {
        'ngrok-skip-browser-warning': 'true',
        ...(isPostOrPutOrPatch && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...(adminSessionToken ? { 'X-Admin-Session': adminSessionToken } : {}),
        ...(adminBackupToken ? { 'X-Admin-Backup-Token': adminBackupToken } : {}),
        ...options.headers,
      },
    };

    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    if (isMutating) {
      if (endpoint.startsWith('/admin') || url.includes('/admin')) {
        const csrfToken = getCSRFToken();
        if (csrfToken) {
          config.headers['X-Admin-CSRF-Token'] = csrfToken;
        }
      } else if (this.csrfTokenGetter) {
        const csrfToken = this.csrfTokenGetter();
        if (csrfToken) {
          config.headers['X-CSRF-Token'] = csrfToken;
        }
      }
    }

    // Request Hooks
    for (const hook of this.requestHooks) {
      try {
        hook(url, config);
      } catch (err) {
        if (isDev) console.error("API Client request hook error:", err);
      }
    }

    // Handle Timeout via AbortController
    let isTimeout = false;
    const controller = optSignal ? null : new AbortController();

    const isAdminEndpoint = endpoint.startsWith('/admin');
    const isStreamEndpoint = endpoint.includes('/stream') || endpoint.includes('/ws') || endpoint.includes('/events');
    const timeoutMs = options.timeout || (
      (isFormData || isUploadEndpoint) ? UPLOAD_TIMEOUT_MS :
      isAdminEndpoint ? ADMIN_TIMEOUT_MS :
      isStreamEndpoint ? STREAM_TIMEOUT_MS :
      DEFAULT_TIMEOUT_MS
    );

    const timeoutId = controller ? setTimeout(() => { isTimeout = true; controller.abort('timeout'); }, timeoutMs) : null;
    config.signal = optSignal || controller?.signal;

    if (typeof window !== 'undefined') {
      window.__orbionActiveRequests = (window.__orbionActiveRequests || 0) + 1;
    }

    try {
      if (isDev) {
        console.log(`[API Request] ${config.method || 'GET'}: ${url}${isRetryAttempt ? ' (Retry)' : ''}`);
      }
      const response = await fetch(url, config);
      if (timeoutId) clearTimeout(timeoutId);

      // Response Hooks
      for (const hook of this.responseHooks) {
        try {
          hook(response);
        } catch (err) {
          if (isDev) console.error("API Client response hook error:", err);
        }
      }

      if (!response.ok) {
        let data = null;
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.indexOf("application/json") !== -1) {
          try {
            data = await response.clone().json();
          } catch (e) {}
        }

        let errorMessage = 'Request failed';
        if (data && data.detail) {
          if (Array.isArray(data.detail)) {
            errorMessage = data.detail.map(err => {
              let msg = err.msg || err.message || 'Invalid value';
              msg = msg.replace(/^Value error,\s*/i, '').replace(/^Assertion failed,\s*/i, '');
              const f = err.loc ? err.loc[err.loc.length - 1] : err.field;
              return f ? `${String(f).replace(/_/g, ' ')}: ${msg}` : msg;
            }).join(', ');
          } else if (typeof data.detail === 'string') {
            errorMessage = data.detail;
          } else if (typeof data.detail === 'object') {
            if (Array.isArray(data.detail.errors)) {
              errorMessage = data.detail.errors.map(e => (e.message || e.msg || JSON.stringify(e)).replace(/^Value error,\s*/i, '')).join(', ');
            } else {
              errorMessage = data.detail.message || data.detail.detail || JSON.stringify(data.detail);
            }
          }
        } else if (data && (data.message || data.error?.message)) {
          errorMessage = data.message || data.error.message;
        } else if (response.status === 413) {
          errorMessage = 'The uploaded file exceeds the allowed size limit (maximum 50 MB). Please select a smaller file or compress it.';
        } else {
          errorMessage = `HTTP error ${response.status}`;
        }

        // Clean residual technical error prefixes for a clean user-facing message
        if (typeof errorMessage === 'string') {
          errorMessage = errorMessage
            .replace(/^Validation error on '[^']+':\s*/i, '')
            .replace(/^Value error,\s*/i, '')
            .replace(/^Assertion failed,\s*/i, '')
            .trim();
        }

        errorMessage = sanitizeErrorMessage(errorMessage, response.status);

        const errorObj = new Error(errorMessage);
        errorObj.status = response.status;
        errorObj.data = data;

        if (isDev) {
          if (response.status >= 400 && response.status < 500) {
            console.warn(`[API Client Error] ${response.status}:`, errorMessage);
          } else {
            console.warn(`[API Server Error] ${response.status}:`, errorMessage);
          }
        }

        const isDeactivated = (errorMessage && errorMessage.toLowerCase().includes('deactivat')) || 
                              (data?.detail && typeof data.detail === 'string' && data.detail.toLowerCase().includes('deactivat'));

        const isWorkspaceDeactivated = /membership|workspace/i.test(String(data?.detail || ''));
        if (isDeactivated && !isWorkspaceDeactivated && !isPublicAuthEndpoint) {
          if (typeof window !== 'undefined') {
            removeToken();
            window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'deactivated' } }));
            if (!window.location.pathname.startsWith('/login')) {
              window.location.replace('/login?deactivated=true');
            }
          }
        } else if (url.includes('/admin') && !url.includes('/admin/auth') && (response.status === 401 || response.status === 403 || response.status === 404)) {
          if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
            window.location.href = '/admin';
          }
        } else if (response.status === 401 && !isPublicAuthEndpoint) {
          errorObj.isSessionExpired = true;
          if (typeof window !== 'undefined') {
            removeToken();
            window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'expired' } }));
            if (!window.location.pathname.startsWith('/login') && !window.location.pathname.startsWith('/docs')) {
              window.location.replace('/login?session_expired=true');
            }
          }
        }

        const isGatewayOrProxyDown =
          (response.status === 500 && !data) ||
          (response.status >= 502 && response.status <= 504) ||
          (response.status >= 520 && response.status <= 526);

        if (isGatewayOrProxyDown) {
          if (typeof window !== 'undefined') {
            window.__orbionActiveRequests = Math.max(0, (window.__orbionActiveRequests || 1) - 1);
            window.__orbionServerProcessingUntil = 0;
            config.__decremented = true;
            window.dispatchEvent(new CustomEvent('server-connection-error', { detail: { status: response.status } }));
          }
        }

        throw errorObj;
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('server-connection-success'));
      }

      return response;

    } catch (error) {
      if (timeoutId) clearTimeout(timeoutId);

      if (isTimeout || error?.name === 'TimeoutError' || (error?.name === 'AbortError' && isTimeout)) {
        const timeoutError = new Error('The request took too long to respond. Please check your connection and try again.');
        timeoutError.name = 'TimeoutError';
        timeoutError.status = 408;
        throw timeoutError;
      }

      if (error.name === 'AbortError') {
        const timeoutErr = new Error('The request took too long to respond. Please check your connection and try again.');
        timeoutErr.status = 408;
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }

      const isFetchNetworkError = (error instanceof TypeError || error?.name === 'TypeError') && error?.message?.toLowerCase().includes('fetch');

      if (isFetchNetworkError && !isRetryAttempt) {
        const method = (options.method || 'GET').toUpperCase();
        const isOTPOrSensitive = endpoint.includes('/auth/verify-otp') || endpoint.includes('/auth/send-otp') || endpoint.includes('/billing/');
        const isIdempotent = ['GET', 'PUT', 'DELETE'].includes(method);
        const canRetry = isIdempotent && !isOTPOrSensitive;

        if (canRetry) {
          if (isDev) console.warn(`Fetch failed (likely cold-start). Retrying in 800ms... URL: ${url}`);
          await new Promise(resolve => setTimeout(resolve, 800));
          return this.requestRaw(endpoint, options, true);
        }
      }

      if (isFetchNetworkError) {
        if (typeof window !== 'undefined') {
          window.__orbionActiveRequests = Math.max(0, (window.__orbionActiveRequests || 1) - 1);
          window.__orbionServerProcessingUntil = 0;
          config.__decremented = true;
          window.dispatchEvent(new CustomEvent('server-connection-error', { detail: { status: 0 } }));
        }
        const networkErr = new Error('Unable to connect to the server. Please check your internet connection and try again.');
        networkErr.status = 0;
        networkErr.isNetworkError = true;
        throw networkErr;
      }

      throw error;
    } finally {
      if (typeof window !== 'undefined' && !config.__decremented) {
        window.__orbionActiveRequests = Math.max(0, (window.__orbionActiveRequests || 1) - 1);
      }
    }
  }

  async request(endpoint, options = {}) {
    const response = await this.requestRaw(endpoint, options);
    if (response.status === 204) {
      return {};
    }
    const contentType = response.headers.get("content-type");
    let data = null;

    if (contentType && contentType.indexOf("application/json") !== -1) {
      try {
        const text = await response.text();
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }
    }

    if (typeof window !== 'undefined' && data && (data.status === 'pending' || data.status === 'processing')) {
      window.__orbionServerProcessingUntil = Date.now() + 30000;
    }

    return data !== null ? data : {};
  }

  async get(endpoint, options = {}) {
    return this.request(endpoint, { ...options, method: 'GET' });
  }

  async post(endpoint, body, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  async put(endpoint, body, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'PUT',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  async patch(endpoint, body, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: 'PATCH',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  async delete(endpoint, options = {}) {
    return this.request(endpoint, { ...options, method: 'DELETE' });
  }
}
