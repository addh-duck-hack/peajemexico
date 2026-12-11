const { sendError } = require("../utils/httpResponses");

// IP del cliente según Express: `req.ip` ya respeta `app.set("trust proxy", N)` de
// server.js y toma de X-Forwarded-For solo los saltos que agregaron proxies de confianza.
// No leer X-Forwarded-For directo: su primer valor lo controla el cliente, y con una IP
// falsa distinta en cada petición se evadía cualquier límite.
const getClientIp = (req) => req.ip || req.socket?.remoteAddress || "unknown";

// Cada cuánto se purgan las entradas vencidas, y tope de IPs distintas por limitador. Sin
// esto el Map crece sin límite (memoria) con cada IP nueva que llega.
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_TRACKED_KEYS = 50000;

const createRateLimiter = ({ windowMs, max, code, message }) => {
  const requests = new Map();

  const sweepExpired = (now) => {
    for (const [key, record] of requests) {
      if (record.resetAt <= now) requests.delete(key);
    }
  };

  // unref(): el temporizador no mantiene vivo el proceso por sí solo
  setInterval(() => sweepExpired(Date.now()), SWEEP_INTERVAL_MS).unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = getClientIp(req);
    const record = requests.get(key);

    if (!record && requests.size >= MAX_TRACKED_KEYS) {
      sweepExpired(now);
      if (requests.size >= MAX_TRACKED_KEYS) {
        // Sigue lleno tras purgar: se está recibiendo tráfico de demasiadas IPs a la vez.
        // Se rechaza (fail-closed) en vez de dejar crecer la memoria o dejar pasar sin límite.
        const retryAfterSec = Math.max(1, Math.ceil(SWEEP_INTERVAL_MS / 1000));
        res.setHeader("Retry-After", String(retryAfterSec));
        return sendError(res, 429, code, message, { retryAfterSec });
      }
    }

    if (!record || record.resetAt <= now) {
      requests.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(max - 1));
      res.setHeader("X-RateLimit-Reset", String(Math.ceil((now + windowMs) / 1000)));
      return next();
    }

    if (record.count >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", "0");
      res.setHeader("X-RateLimit-Reset", String(Math.ceil(record.resetAt / 1000)));
      return sendError(res, 429, code, message, { retryAfterSec });
    }

    record.count += 1;
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - record.count)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(record.resetAt / 1000)));
    return next();
  };
};

const registerRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  code: "RATE_LIMIT_REGISTER_EXCEEDED",
  message: "Demasiados intentos de registro. Intenta nuevamente más tarde.",
});

const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  code: "RATE_LIMIT_LOGIN_EXCEEDED",
  message: "Demasiados intentos de inicio de sesión. Intenta nuevamente más tarde.",
});

const contactEmailRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 8,
  code: "RATE_LIMIT_CONTACT_EXCEEDED",
  message: "Demasiados intentos de envío de contacto. Intenta nuevamente más tarde.",
});

const tollCalculatorRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  code: "RATE_LIMIT_TOLL_CALCULATOR_EXCEEDED",
  message: "Demasiadas consultas de rutas/casetas. Intenta nuevamente más tarde.",
});

const emailPreferencesRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  code: "RATE_LIMIT_EMAIL_PREFERENCES_EXCEEDED",
  message: "Demasiados intentos. Intenta nuevamente más tarde.",
});

// Cada solicitud manda un correo: límite bajo para que no sirva para inundar buzones
// ni para enumerar correos registrados.
const forgotPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  code: "RATE_LIMIT_FORGOT_PASSWORD_EXCEEDED",
  message: "Demasiadas solicitudes de cambio de contraseña. Intenta nuevamente más tarde.",
});

const resetPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  code: "RATE_LIMIT_RESET_PASSWORD_EXCEEDED",
  message: "Demasiados intentos de cambio de contraseña. Intenta nuevamente más tarde.",
});

module.exports = {
  createRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
  registerRateLimiter,
  loginRateLimiter,
  contactEmailRateLimiter,
  tollCalculatorRateLimiter,
  emailPreferencesRateLimiter,
};
