const jwt = require("jsonwebtoken");

const JWT_ALGORITHM = "HS256";
const ACCESS_TOKEN_TYPE = "access";
const EMAIL_VERIFICATION_TOKEN_TYPE = "email_verification";
const RESET_PASSWORD_TOKEN_TYPE = "reset_password";
const EMAIL_PREFERENCES_TOKEN_TYPE = "email_preferences";
// El link de baja viaja en el footer de los correos y debe seguir funcionando mucho
// después de enviado, por eso tiene su propia expiración (opcional) más larga.
const DEFAULT_EMAIL_PREFERENCES_EXPIRES_IN = "365d";

const readJwtConfig = () => {
  const requiredVars = [
    "JWT_SECRET",
    "JWT_ISSUER",
    "JWT_AUDIENCE",
    "JWT_ACCESS_EXPIRES_IN",
    "JWT_EMAIL_VERIFY_EXPIRES_IN",
  ];

  const missingVars = requiredVars.filter((key) => !process.env[key] || !String(process.env[key]).trim());
  if (missingVars.length > 0) {
    throw new Error(`Faltan variables JWT obligatorias: ${missingVars.join(", ")}`);
  }

  const secret = String(process.env.JWT_SECRET).trim();
  if (secret.length < 32) {
    throw new Error("JWT_SECRET debe tener al menos 32 caracteres.");
  }

  return {
    secret,
    issuer: String(process.env.JWT_ISSUER).trim(),
    audience: String(process.env.JWT_AUDIENCE).trim(),
    accessExpiresIn: String(process.env.JWT_ACCESS_EXPIRES_IN).trim(),
    emailVerifyExpiresIn: String(process.env.JWT_EMAIL_VERIFY_EXPIRES_IN).trim(),
    emailPreferencesExpiresIn:
      String(process.env.JWT_EMAIL_PREFERENCES_EXPIRES_IN || "").trim() || DEFAULT_EMAIL_PREFERENCES_EXPIRES_IN,
  };
};

const validateJwtEnvConfig = () => {
  readJwtConfig();
};

// Versión de contraseña del usuario al emitir el token (claim `pv`, ver passwordVersion en
// user.model.js). Los tokens emitidos antes de existir el claim no lo traen: cuentan como 0.
const toPasswordVersion = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const getTokenPasswordVersion = (decoded) => toPasswordVersion(decoded?.pv);

const signAccessToken = ({ id, role, passwordVersion }) => {
  const config = readJwtConfig();
  const subject = String(id);

  return jwt.sign(
    { id: subject, role, pv: toPasswordVersion(passwordVersion), tokenType: ACCESS_TOKEN_TYPE },
    config.secret,
    {
      algorithm: JWT_ALGORITHM,
      issuer: config.issuer,
      audience: config.audience,
      subject,
      expiresIn: config.accessExpiresIn,
    }
  );
};

const signEmailVerificationToken = ({ id }) => {
  const config = readJwtConfig();
  const subject = String(id);

  return jwt.sign(
    { id: subject, tokenType: EMAIL_VERIFICATION_TOKEN_TYPE },
    config.secret,
    {
      algorithm: JWT_ALGORITHM,
      issuer: config.issuer,
      audience: config.audience,
      subject,
      expiresIn: config.emailVerifyExpiresIn,
    }
  );
};

const signResetPasswordToken = ({ id, passwordVersion }) => {
  const config = readJwtConfig();
  const subject = String(id);

  return jwt.sign(
    { id: subject, pv: toPasswordVersion(passwordVersion), tokenType: RESET_PASSWORD_TOKEN_TYPE },
    config.secret,
    {
      algorithm: JWT_ALGORITHM,
      issuer: config.issuer,
      audience: config.audience,
      subject,
      expiresIn: config.emailVerifyExpiresIn, // Usar el mismo tiempo de expiración
    }
  );
};

const signEmailPreferencesToken = ({ id }) => {
  const config = readJwtConfig();
  const subject = String(id);

  return jwt.sign(
    { id: subject, tokenType: EMAIL_PREFERENCES_TOKEN_TYPE },
    config.secret,
    {
      algorithm: JWT_ALGORITHM,
      issuer: config.issuer,
      audience: config.audience,
      subject,
      expiresIn: config.emailPreferencesExpiresIn,
    }
  );
};

const verifyAccessToken = (token) => {
  const config = readJwtConfig();
  const decoded = jwt.verify(token, config.secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: config.issuer,
    audience: config.audience,
  });

  if (decoded.tokenType !== ACCESS_TOKEN_TYPE) {
    const error = new Error("Tipo de token inválido para acceso.");
    error.code = "JWT_INVALID_TOKEN_TYPE";
    throw error;
  }

  return decoded;
};

const verifyEmailVerificationToken = (token) => {
  const config = readJwtConfig();
  const decoded = jwt.verify(token, config.secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: config.issuer,
    audience: config.audience,
  });

  if (decoded.tokenType !== EMAIL_VERIFICATION_TOKEN_TYPE) {
    const error = new Error("Tipo de token inválido para verificación de correo.");
    error.code = "JWT_INVALID_TOKEN_TYPE";
    throw error;
  }

  return decoded;
};

const verifyResetPasswordToken = (token) => {
  const config = readJwtConfig();
  const decoded = jwt.verify(token, config.secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: config.issuer,
    audience: config.audience,
  });

  if (decoded.tokenType !== RESET_PASSWORD_TOKEN_TYPE) {
    const error = new Error("Tipo de token inválido para reset de contraseña.");
    error.code = "JWT_INVALID_TOKEN_TYPE";
    throw error;
  }

  return decoded;
};

const verifyEmailPreferencesToken = (token) => {
  const config = readJwtConfig();
  const decoded = jwt.verify(token, config.secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: config.issuer,
    audience: config.audience,
  });

  if (decoded.tokenType !== EMAIL_PREFERENCES_TOKEN_TYPE) {
    const error = new Error("Tipo de token inválido para preferencias de correo.");
    error.code = "JWT_INVALID_TOKEN_TYPE";
    throw error;
  }

  return decoded;
};

module.exports = {
  signAccessToken,
  signEmailVerificationToken,
  signResetPasswordToken,
  signEmailPreferencesToken,
  verifyAccessToken,
  verifyEmailVerificationToken,
  verifyResetPasswordToken,
  verifyEmailPreferencesToken,
  validateJwtEnvConfig,
  getTokenPasswordVersion,
};
