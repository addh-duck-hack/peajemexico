const mongoose = require("mongoose");
const bcrypt = require('bcrypt');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true
  },
  role: {
    type: String,
    enum: ['super_admin', 'customer'],
    default: 'customer'
  },
  profileImage: {
    type: String, // Almacena la ruta de la imagen subida
    default: '/user.png'
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  // true cuando el usuario se dio de baja desde el link de sus correos: no se le
  // envían correos informativos/promocionales (bienvenida, novedades). Los correos
  // transaccionales que él mismo solicita (verificación, reset de contraseña) no
  // dependen de esta bandera.
  emailOptOut: {
    type: Boolean,
    default: false
  },
  // Fecha del último envío del correo de bienvenida (automático al verificar la cuenta
  // o manual desde /admin/usuarios). null = nunca se le ha enviado.
  welcomeEmailSentAt: {
    type: Date,
    default: null
  },
  // Se incrementa en cada cambio de contraseña y viaja en los tokens de sesión y de reset
  // (claim `pv`). Un token con otro valor se rechaza: así cambiar la contraseña cierra las
  // sesiones abiertas y el link de reset sirve una sola vez. Usuarios previos a este campo
  // leen 0, que es lo que se asume para tokens emitidos antes de que existiera el claim.
  passwordVersion: {
    type: Number,
    default: 0
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Middleware para encriptar la contraseña antes de guardar
// Mongoose 9: los hooks pre ya no reciben next(); un error lanzado aquí aborta el guardado.
userSchema.pre('save', async function () {
  const user = this;

  // Solo encriptar la contraseña si ha sido modificada o es nueva
  if (!user.isModified('password')) return;

  // Cambio de contraseña de una cuenta existente: invalida tokens previos (ver passwordVersion)
  if (!user.isNew) {
    user.passwordVersion = (user.passwordVersion || 0) + 1;
  }

  const salt = await bcrypt.genSalt(10); // Genera un "salt" para añadir más seguridad
  user.password = await bcrypt.hash(user.password, salt); // Encripta la contraseña
});

// Método para verificar contraseñas
userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password); // Compara contraseñas
};

// Cambia la contraseña solo si passwordVersion sigue siendo `expectedVersion`, en una sola
// operación atómica: dos usos simultáneos del mismo link de reset no pueden pasar ambos.
// Devuelve el usuario actualizado, o null si la versión ya no coincide (link ya usado).
userSchema.statics.resetPasswordIfVersion = async function (id, expectedVersion, newPassword) {
  const hash = await bcrypt.hash(newPassword, await bcrypt.genSalt(10));
  const versionFilter = expectedVersion === 0
    ? { $in: [0, null] } // usuarios previos al campo no lo tienen guardado
    : expectedVersion;

  return this.findOneAndUpdate(
    { _id: id, passwordVersion: versionFilter },
    { $set: { password: hash }, $inc: { passwordVersion: 1 } },
    { returnDocument: "after" }
  );
};

const User = mongoose.model("User", userSchema);
module.exports = User;
