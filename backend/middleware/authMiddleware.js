const { sendError } = require("../utils/httpResponses");
const { verifyAccessToken, getTokenPasswordVersion } = require("../utils/jwt");
const User = require("../models/user.model");

const ROLES = Object.freeze({
  SUPER_ADMIN: "super_admin",
  CUSTOMER: "customer"
});

const ALLOWED_ROLES = Object.values(ROLES);
const STAFF_ROLES = Object.freeze([
  ROLES.SUPER_ADMIN
]);

const isValidRole = (role) => ALLOWED_ROLES.includes(role);

const extractBearerToken = (authHeader = "") => {
  if (!authHeader) return null;
  const [scheme, token] = authHeader.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
};

// Middleware para verificar el token JWT
const verifyToken = async (req, res, next) => {
  const authHeader = req.header("Authorization");
  const token = extractBearerToken(authHeader);

  if (!token) {
    return sendError(res, 401, "TOKEN_REQUIRED", "Acceso denegado. Token Bearer requerido.");
  }

  let verified;
  try {
    verified = verifyAccessToken(token);
  } catch (error) {
    return sendError(res, 401, "TOKEN_INVALID_OR_EXPIRED", "Token no válido o expirado.");
  }

  // La firma no basta: el token se revoca si la cuenta se eliminó o si la contraseña
  // cambió después de emitirlo (passwordVersion distinto al claim `pv`).
  let user;
  try {
    user = await User.findById(verified.id).select("role passwordVersion").lean();
  } catch (error) {
    console.error("Error validando la sesión:", error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error interno del servidor");
  }

  if (!user || (user.passwordVersion || 0) !== getTokenPasswordVersion(verified)) {
    return sendError(res, 401, "TOKEN_REVOKED", "La sesión ya no es válida. Inicia sesión nuevamente.");
  }

  // El rol se toma de la base y no del token, para que un cambio de rol aplique de inmediato
  if (!isValidRole(user.role)) {
    return sendError(res, 401, "TOKEN_INVALID_ROLE", "Token con rol inválido.");
  }

  req.user = {
    ...verified,
    role: user.role,
  };
  return next();
};

const authorizeRoles = (...allowedRoles) => {
  const invalidRoles = allowedRoles.filter((role) => !isValidRole(role));
  const validAllowedRoles = allowedRoles.filter(isValidRole);

  return (req, res, next) => {
    if (invalidRoles.length > 0) {
      return sendError(res, 500, "RBAC_CONFIGURATION_INVALID", "Configuración RBAC inválida en el servidor.");
    }

    if (!req.user) {
      return sendError(res, 401, "AUTHENTICATION_REQUIRED", "No autenticado.");
    }

    const userRole = req.user.role;
    if (!validAllowedRoles.includes(userRole)) {
      return sendError(res, 403, "FORBIDDEN", "No tienes permisos para realizar esta acción.");
    }

    next();
  };
};

const authorizeSelfOrRoles = (idParam, ...allowedRoles) => {
  const roleCheckMiddleware = authorizeRoles(...allowedRoles);

  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, "AUTHENTICATION_REQUIRED", "No autenticado.");
    }

    const requestedId = req.params[idParam];
    if (requestedId && String(req.user.id) === String(requestedId)) {
      return next();
    }

    return roleCheckMiddleware(req, res, next);
  };
};

const authorizeSelf = (idParam) => {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, "AUTHENTICATION_REQUIRED", "No autenticado.");
    }

    const requestedId = req.params[idParam];
    if (!requestedId || String(req.user.id) !== String(requestedId)) {
      return sendError(res, 403, "FORBIDDEN", "No tienes permisos para realizar esta acción.");
    }

    return next();
  };
};

module.exports = {
  verifyToken,
  authorizeRoles,
  authorizeSelfOrRoles,
  authorizeSelf,
  isValidRole,
  ROLES,
  STAFF_ROLES,
};
