const express = require("express");
const router = express.Router();
const User = require("../models/user.model");
const { verifyToken, authorizeRoles, authorizeSelfOrRoles, authorizeSelf, isValidRole, ROLES } = require('../middleware/authMiddleware');
const {
  validateObjectIdParam,
  validateRegisterPayload,
  validateLoginPayload,
  validateUpdateUserPayload,
  validatePasswordChangePayload,
  validateForgotPasswordPayload,
  validateResetPasswordPayload,
} = require("../middleware/validationMiddleware");
const {
  registerRateLimiter,
  loginRateLimiter,
  emailPreferencesRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
} = require("../middleware/rateLimitMiddleware");
const { createSingleImageUploadMiddlewares } = require("../middleware/imageUploadMiddleware");
const { sendError } = require("../utils/httpResponses");
const { buildVerifyAccountEmail, buildResetPasswordEmail, buildWelcomeEmail, getLogoAttachment } = require("../utils/emailTemplates");
const nodemailer = require('nodemailer');
const {
  signAccessToken,
  signEmailVerificationToken,
  signResetPasswordToken,
  signEmailPreferencesToken,
  verifyEmailVerificationToken,
  verifyResetPasswordToken,
  verifyEmailPreferencesToken,
  getTokenPasswordVersion,
} = require("../utils/jwt");

const sanitizeUser = (userDoc) => {
  if (!userDoc) return null;
  const user = typeof userDoc.toObject === "function" ? userDoc.toObject() : { ...userDoc };
  delete user.password;
  delete user.passwordVersion;
  return user;
};

const {
  uploadMiddleware: uploadProfileImage,
  sanitizeAndStoreMiddleware: sanitizeProfileImageUpload,
} = createSingleImageUploadMiddlewares({
  fieldName: "profileImage",
  filePrefix: "profileImage",
  maxFileSizeMB: 5,
});

// Transporter de la bandeja transaccional (verificación, reset, bienvenida)
const createCodesTransporter = () => nodemailer.createTransport({
  host: process.env.EMAIL_CODES_HOST,
  port: parseInt(process.env.EMAIL_CODES_PORT || '587', 10),
  secure: false,
  auth: {
    user: process.env.EMAIL_CODES_USER,
    pass: process.env.EMAIL_CODES_PASS,
  },
});

// Correo de verificación de cuenta: lleva a la página /users/verify del frontend con un
// token `email_verification` nuevo (expira según JWT_EMAIL_VERIFY_EXPIRES_IN). Se usa al
// registrarse y en el reenvío manual desde /admin/usuarios.
const sendVerificationEmail = async (user) => {
  const token = signEmailVerificationToken({ id: user._id });
  // Url de frontend (no un endpoint) para dar visibilidad al usuario del resultado
  const verifyUrl = `${process.env.FRONTEND_URL}/users/verify?token=${token}`;

  const { subject, html, text } = buildVerifyAccountEmail({ name: user.name, verifyUrl });
  const logoAttachment = await getLogoAttachment();

  await createCodesTransporter().sendMail({
    from: process.env.EMAIL_CODES_USER,
    to: user.email,
    subject,
    text,
    html,
    attachments: [logoAttachment],
  });
};

// Correo de bienvenida: se manda automáticamente justo después de que el usuario verifica
// su correo, y manualmente desde /admin/usuarios. Incluye en el footer (y en el header
// List-Unsubscribe) el link de baja, que lleva a la página /baja del frontend con un
// token `email_preferences`. Devuelve false (sin enviar) si el usuario se dio de baja.
const sendWelcomeEmail = async (user) => {
  if (user.emailOptOut) return false;

  const frontendBase = process.env.FRONTEND_URL;
  const token = signEmailPreferencesToken({ id: user._id });
  const unsubscribeUrl = `${frontendBase}/baja?token=${token}`;
  const calculatorUrl = `${frontendBase}/calcular-mi-ruta`;

  const { subject, html, text } = buildWelcomeEmail({ name: user.name, calculatorUrl, unsubscribeUrl });
  const logoAttachment = await getLogoAttachment();

  await createCodesTransporter().sendMail({
    from: process.env.EMAIL_CODES_USER,
    to: user.email,
    subject,
    text,
    html,
    attachments: [logoAttachment],
    headers: { "List-Unsubscribe": `<${unsubscribeUrl}>` },
  });

  user.welcomeEmailSentAt = new Date();
  await user.save();
  return true;
};

// Resuelve el usuario dueño de un token `email_preferences` (link de baja). Responde el
// error correspondiente y devuelve null si el token o el usuario no son válidos.
const resolveEmailPreferencesUser = async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (!token) {
    sendError(res, 400, "EMAIL_PREFERENCES_TOKEN_REQUIRED", "Token de baja requerido");
    return null;
  }

  let decoded;
  try {
    decoded = verifyEmailPreferencesToken(token);
  } catch (err) {
    sendError(res, 400, "EMAIL_PREFERENCES_TOKEN_INVALID_OR_EXPIRED", "El enlace es inválido o ya expiró");
    return null;
  }

  const user = await User.findById(decoded.id);
  if (!user) {
    sendError(res, 404, "USER_NOT_FOUND", "Esta cuenta ya fue eliminada.");
    return null;
  }

  return user;
};

// Ruta para registrar un nuevo usuario
router.post("/register", registerRateLimiter, validateRegisterPayload, async (req, res) => {
  try {
    // No aceptar role desde el cliente al registrar; forzar 'customer'
    const { name, email, password } = req.body;

    // Verificar si el correo ya está registrado
    const existing = await User.findOne({ email });
    if (existing) {
      return sendError(res, 409, "EMAIL_ALREADY_REGISTERED", "El correo ya está registrado");
    }

    const user = new User({ name, email, password, role: ROLES.CUSTOMER });
    await user.save(); // Aquí la contraseña se encriptará automáticamente
    // Enviar correo de verificación (no bloquear el flujo si falla el envío)
    sendVerificationEmail(user).catch(err => {
      console.error('Error enviando correo de verificación:', err);
    });

    res.status(201).json({
      message: "Usuario registrado con éxito. Revisa tu correo para verificar la cuenta.",
      user: sanitizeUser(user),
    });
  } catch (error) {
    // Manejo de errores comunes
    if (error.name === 'ValidationError') {
      // Concatenar mensajes de validación de Mongoose
      const messages = Object.values(error.errors).map(e => e.message).join(', ');
      return sendError(res, 400, "VALIDATION_ERROR", messages);
    }

    // Error por clave duplicada (por si no se detectó antes)
    if (error.code === 11000) {
      return sendError(res, 409, "EMAIL_ALREADY_REGISTERED", "El correo ya está registrado");
    }

    // Error genérico
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al registrar el usuario");
  }
});

// Ruta para verificar el token de email y activar la cuenta
router.get('/verify', async (req, res) => {
  const token = req.query.token;
  if (!token) {
    return sendError(res, 400, "VERIFICATION_TOKEN_REQUIRED", "Token de verificación requerido");
  }

  try {
    const decoded = verifyEmailVerificationToken(token);
    const user = await User.findById(decoded.id);
    if (!user) return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");

    if (user.isVerified) {
      return res.status(200).json({ message: 'Usuario ya verificado, puedes iniciar sesión' });
    }

    user.isVerified = true;
    await user.save();

    // Enviar correo de bienvenida (no bloquear el flujo si falla el envío)
    sendWelcomeEmail(user).catch(err => {
      console.error('Error enviando correo de bienvenida:', err);
    });

    res.status(200).json({ message: 'Usuario verificado correctamente, ya puedes iniciar sesión' });
  } catch (err) {
    console.error('Error verificando token:', err);
    return sendError(res, 400, "VERIFICATION_TOKEN_INVALID_OR_EXPIRED", "Token inválido o expirado");
  }
});

// Estado actual del link de baja, para que la página /baja muestre la opción correcta:
// `subscribed` (puede darse de baja) o `unsubscribed` (puede volver a darse de alta).
// Si la cuenta ya fue eliminada responde 404 USER_NOT_FOUND.
router.post('/email-preferences/status', emailPreferencesRateLimiter, async (req, res) => {
  try {
    const user = await resolveEmailPreferencesUser(req, res);
    if (!user) return;

    res.status(200).json({ emailOptOut: Boolean(user.emailOptOut) });
  } catch (error) {
    console.error('Error consultando preferencias de correo:', error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al procesar la solicitud");
  }
});

// Baja de correos: el usuario conserva su cuenta pero ya no recibe correos informativos.
// Se autentica con el token del link de baja, no requiere sesión.
router.post('/email-preferences/unsubscribe', emailPreferencesRateLimiter, async (req, res) => {
  try {
    const user = await resolveEmailPreferencesUser(req, res);
    if (!user) return;

    if (!user.emailOptOut) {
      user.emailOptOut = true;
      await user.save();
    }

    res.status(200).json({
      message: 'Listo, ya no te enviaremos más correos. Tu cuenta sigue activa.',
      emailOptOut: true,
    });
  } catch (error) {
    console.error('Error en baja de correos:', error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al procesar la solicitud");
  }
});

// Alta de correos: revierte la baja desde el mismo link.
router.post('/email-preferences/subscribe', emailPreferencesRateLimiter, async (req, res) => {
  try {
    const user = await resolveEmailPreferencesUser(req, res);
    if (!user) return;

    if (user.emailOptOut) {
      user.emailOptOut = false;
      await user.save();
    }

    res.status(200).json({
      message: 'Listo, volverás a recibir nuestros correos.',
      emailOptOut: false,
    });
  } catch (error) {
    console.error('Error en alta de correos:', error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al procesar la solicitud");
  }
});

// Eliminación de cuenta desde el link de baja: borra al usuario (y su correo) por completo.
router.post('/email-preferences/delete-account', emailPreferencesRateLimiter, async (req, res) => {
  try {
    const user = await resolveEmailPreferencesUser(req, res);
    if (!user) return;

    // Las cuentas administrativas no se eliminan desde un link de correo
    if (user.role !== ROLES.CUSTOMER) {
      return sendError(res, 403, "FORBIDDEN_DELETE_USER", "Esta cuenta no puede eliminarse desde este enlace.");
    }

    await User.findByIdAndDelete(user._id);

    res.status(200).json({ message: 'Tu cuenta y tu correo fueron eliminados. Ya no recibirás más correos.' });
  } catch (error) {
    console.error('Error eliminando cuenta desde link de baja:', error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al procesar la solicitud");
  }
});

// Ruta para solicitar reset de contraseña. Responde siempre lo mismo exista o no el
// correo, para no revelar qué cuentas están registradas. El email llega validado como
// string (validateForgotPasswordPayload): un objeto como {"$gt": ""} ya no llega a Mongo.
const FORGOT_PASSWORD_MESSAGE =
  "Si el correo está registrado, recibirás un enlace para cambiar la contraseña.";

router.post('/forgot-password', forgotPasswordRateLimiter, validateForgotPasswordPayload, async (req, res) => {
  const { email } = req.body;

  try {
    const user = await User.findOne({ email });

    if (user) {
      const token = signResetPasswordToken({ id: user._id, passwordVersion: user.passwordVersion });
      const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${token}`;
      const { subject, html, text } = buildResetPasswordEmail({ name: user.name, resetUrl });

      // Envío en segundo plano: esperar al SMTP solo cuando el usuario existe haría que
      // el tiempo de respuesta revelara si el correo está registrado.
      getLogoAttachment()
        .then((logoAttachment) => createCodesTransporter().sendMail({
          from: process.env.EMAIL_CODES_USER,
          to: user.email,
          subject,
          text,
          html,
          attachments: [logoAttachment],
        }))
        .catch(err => {
          console.error('Error enviando correo de reset:', err);
        });
    }

    res.status(200).json({ message: FORGOT_PASSWORD_MESSAGE });
  } catch (error) {
    console.error('Error en forgot-password:', error);
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al procesar la solicitud");
  }
});

// Ruta para resetear la contraseña con token
router.post('/reset-password', resetPasswordRateLimiter, validateResetPasswordPayload, async (req, res) => {
  const { newPassword, token } = req.body;

  try {
    const decoded = verifyResetPasswordToken(token);
    const user = await User.findById(decoded.id);
    if (!user) return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");

    // Un solo uso: el cambio solo se aplica si passwordVersion sigue siendo el del link, y
    // al aplicarse sube, así que este link (y cualquier otro emitido antes) deja de servir.
    // También cierra todas las sesiones abiertas (ver verifyToken).
    const updated = await User.resetPasswordIfVersion(user._id, getTokenPasswordVersion(decoded), newPassword);
    if (!updated) {
      return sendError(res, 400, "RESET_TOKEN_INVALID_OR_EXPIRED", "Token inválido o expirado");
    }

    res.status(200).json({ message: 'Contraseña cambiada correctamente, ya puede iniciar sesión.' });
  } catch (err) {
    console.error('Error reseteando contraseña:', err);
    return sendError(res, 400, "RESET_TOKEN_INVALID_OR_EXPIRED", "Token inválido o expirado");
  }
});

// Ruta para actualizar un usuario y agregar imagen de perfil
router.put(
  "/:id",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeSelfOrRoles("id", ROLES.SUPER_ADMIN, ROLES.STORE_ADMIN),
  uploadProfileImage,
  sanitizeProfileImageUpload,
  validateUpdateUserPayload,
  async (req, res) => {
  try {
    const userId = req.params.id;
    const actorRole = req.user.role;
    const actorId = String(req.user.id);

    const { name, email, role } = req.body;

    // Crear objeto de actualización con los datos enviados
    const updateData = {};
    if (name !== undefined) {
      updateData.name = name;
    }

    // Si se ha subido una imagen, añadir la ruta al campo profileImage
    if (req.savedImagePath) {
      updateData.profileImage = req.savedImagePath; // Guardar la ruta sanitizada de la imagen
    }

    if (Object.keys(updateData).length === 0 && role === undefined) {
      return sendError(res, 400, "NO_UPDATE_FIELDS", "No se enviaron datos para actualizar.");
    }

    // Actualizar el usuario en la base de datos
    const currentUser = await User.findById(userId).select("role");
    if (!currentUser) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    // El store_admin no puede editar perfiles de super_admin
    if (actorRole === ROLES.STORE_ADMIN && currentUser.role === ROLES.SUPER_ADMIN) {
      return sendError(res, 403, "FORBIDDEN_EDIT_USER", "No tienes permisos para editar este usuario.");
    }

    const isSelfUpdate = actorId === String(currentUser._id);
    if (role !== undefined) {
      if (!isValidRole(role)) {
        return sendError(res, 400, "INVALID_ROLE", "Rol no válido");
      }

      // Solo admins pueden modificar rol
      if (![ROLES.SUPER_ADMIN, ROLES.STORE_ADMIN].includes(actorRole)) {
        return sendError(res, 403, "FORBIDDEN_CHANGE_ROLE", "No tienes permisos para cambiar roles.");
      }

      // Un usuario no puede cambiar su propio rol desde este endpoint
      if (isSelfUpdate) {
        return sendError(res, 400, "CANNOT_CHANGE_OWN_ROLE", "No puedes cambiar tu propio rol.");
      }

      // Un store_admin no puede asignar ni gestionar rol super_admin
      if (actorRole === ROLES.STORE_ADMIN && role === ROLES.SUPER_ADMIN) {
        return sendError(res, 403, "FORBIDDEN_ASSIGN_ROLE", "No tienes permisos para asignar este rol.");
      }

      updateData.role = role;
    }

    const updatedUser = await User.findByIdAndUpdate(userId, updateData, { returnDocument: "after" });

    if (!updatedUser) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    res.status(200).json({ message: "Usuario actualizado correctamente", user: sanitizeUser(updatedUser) });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al actualizar el usuario");
  }
});

// Ruta para cambiar la contraseña del usuario autenticado (solo dueño de la cuenta)
router.patch(
  "/:id/password",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeSelf("id"),
  validatePasswordChangePayload,
  async (req, res) => {
  try {
    const userId = req.params.id;
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return sendError(res, 400, "INVALID_CURRENT_PASSWORD", "La contraseña actual no es correcta.");
    }

    user.password = newPassword;
    await user.save(); // incrementa passwordVersion: revoca todas las sesiones abiertas

    // Se emite un token nuevo para que quien hizo el cambio conserve su sesión; las demás
    // (otros dispositivos, o un token robado) quedan cerradas.
    const token = signAccessToken({ id: user._id, role: user.role, passwordVersion: user.passwordVersion });

    return res.status(200).json({ message: "Contraseña actualizada correctamente.", token });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al actualizar contraseña");
  }
});

// Ruta para obtener todos los usuarios
router.get("/", verifyToken, authorizeRoles(ROLES.SUPER_ADMIN), async (req, res) => {
  try {
    const users = await User.find()
      .select("_id name email role isVerified emailOptOut welcomeEmailSentAt createdAt")
      .sort({ createdAt: -1 });
    res.json(users);
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al obtener usuarios");
  }
});

// Envío manual del correo de bienvenida desde /admin/usuarios (solo cuentas verificadas).
// A diferencia del envío automático, espera el resultado del SMTP para informar al admin.
router.post(
  "/:id/send-welcome-email",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeRoles(ROLES.SUPER_ADMIN),
  async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }
    if (!user.isVerified) {
      return sendError(res, 409, "USER_NOT_VERIFIED", "El usuario aún no verifica su cuenta; envíale el correo de verificación.");
    }
    if (user.emailOptOut) {
      return sendError(res, 409, "USER_EMAIL_OPT_OUT", "El usuario se dio de baja de los correos; no se le envió el correo.");
    }

    try {
      await sendWelcomeEmail(user);
    } catch (err) {
      console.error('Error enviando correo de bienvenida (admin):', err);
      return sendError(res, 502, "EMAIL_SEND_FAILED", "No se pudo enviar el correo. Intenta nuevamente más tarde.");
    }

    res.status(200).json({ message: `Correo de bienvenida enviado a ${user.email}`, user: sanitizeUser(user) });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al enviar el correo de bienvenida");
  }
});

// Reenvío manual del correo de verificación desde /admin/usuarios (solo cuentas sin
// verificar). Genera un link nuevo, útil cuando el del registro ya expiró.
router.post(
  "/:id/send-verification-email",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeRoles(ROLES.SUPER_ADMIN),
  async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }
    if (user.isVerified) {
      return sendError(res, 409, "USER_ALREADY_VERIFIED", "El usuario ya verificó su cuenta.");
    }

    try {
      await sendVerificationEmail(user);
    } catch (err) {
      console.error('Error enviando correo de verificación (admin):', err);
      return sendError(res, 502, "EMAIL_SEND_FAILED", "No se pudo enviar el correo. Intenta nuevamente más tarde.");
    }

    res.status(200).json({ message: `Correo de verificación enviado a ${user.email}`, user: sanitizeUser(user) });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al enviar el correo de verificación");
  }
});

// Usuario de la sesión actual. El frontend lo consulta al cargar la app para confirmar que
// la sesión guardada sigue siendo válida (verifyToken responde 401 TOKEN_REVOKED si la
// contraseña cambió o la cuenta se eliminó) y para refrescar nombre/rol.
// Debe declararse antes de GET /:id, cuya validación de ObjectId rechazaría "me".
router.get("/me", verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return sendError(res, 401, "TOKEN_REVOKED", "La sesión ya no es válida. Inicia sesión nuevamente.");
    }
    res.status(200).json({ user: sanitizeUser(user) });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al consultar la sesión");
  }
});

// Ruta para obtener usuario en especifico
router.get(
  "/:id",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeSelfOrRoles("id", ROLES.SUPER_ADMIN, ROLES.STORE_ADMIN),
  async (req, res) => {
  try {
    const userId = req.params.id;
    const actorRole = req.user.role;

    const user = await User.findById(userId);

    // Verificar si el usuario existe
    if (!user) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    // El store_admin no puede consultar detalle de super_admin
    if (actorRole === ROLES.STORE_ADMIN && user.role === ROLES.SUPER_ADMIN) {
      return sendError(res, 403, "FORBIDDEN_VIEW_USER", "No tienes permisos para consultar este usuario.");
    }

    res.status(200).json(sanitizeUser(user));
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al consultar usuario");
  }
});

// Ruta de login
router.post("/login", loginRateLimiter, validateLoginPayload, async (req, res) => {
  try {
    const { email, password } = req.body;

    // Verificar si el usuario existe
    const user = await User.findOne({ email });
    if (!user) {
      return sendError(res, 401, "INVALID_CREDENTIALS", "Error al iniciar sesión. Verifica tus credenciales.");
    }

    // Verificar que el usuario haya confirmado su email
    if (!user.isVerified) {
      return sendError(res, 403, "ACCOUNT_NOT_VERIFIED", "Cuenta no verificada. Revisa tu correo para activar la cuenta.");
    }

    // Comparar la contraseña proporcionada con la almacenada en la base de datos
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return sendError(res, 401, "INVALID_CREDENTIALS", "Error al iniciar sesión. Verifica tus credenciales.");
    }

    if (!isValidRole(user.role)) {
      return sendError(res, 403, "ROLE_NOT_SUPPORTED", "La cuenta tiene un rol no soportado por el sistema.");
    }

    // Crear un token JWT
    const token = signAccessToken({ id: user._id, role: user.role, passwordVersion: user.passwordVersion });

    // Si todo está bien, autentica el usuario (puedes generar un token JWT aquí si lo deseas)
    const userResponse = {
      ...sanitizeUser(user),
      role: user.role,
    };
    res.status(200).json({ message: "Inicio de sesión exitoso", token, user: userResponse });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al iniciar sesión");
  }
});

// Eliminar un usuario por ID
router.delete(
  "/:id",
  validateObjectIdParam("id"),
  verifyToken,
  authorizeRoles(ROLES.STORE_ADMIN, ROLES.SUPER_ADMIN),
  async (req, res) => {
  try {
    const userId = req.params.id;
    const actorRole = req.user.role;
    const actorId = String(req.user.id);

    const userToDelete = await User.findById(userId);
    if (!userToDelete) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    // Un store_admin no puede eliminar cuentas super_admin
    if (actorRole === ROLES.STORE_ADMIN && userToDelete.role === ROLES.SUPER_ADMIN) {
      return sendError(res, 403, "FORBIDDEN_DELETE_USER", "No tienes permisos para eliminar este usuario.");
    }

    // Evitar auto-eliminación de cuentas administrativas por accidente
    if (actorId === String(userToDelete._id)) {
      return sendError(res, 400, "CANNOT_DELETE_OWN_ACCOUNT", "No puedes eliminar tu propia cuenta.");
    }

    // Buscar y eliminar el usuario por su ID
    const deletedUser = await User.findByIdAndDelete(userId);

    // Verificar si el usuario existía
    if (!deletedUser) {
      return sendError(res, 404, "USER_NOT_FOUND", "Usuario no encontrado");
    }

    res.status(200).json({ message: "Usuario eliminado correctamente", user: sanitizeUser(deletedUser) });
  } catch (error) {
    return sendError(res, 500, "INTERNAL_SERVER_ERROR", "Error al eliminar usuario");
  }
});

module.exports = router;
