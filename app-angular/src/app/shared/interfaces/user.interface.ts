export interface UserResponse {
  message: string;
  token:   string;
  user:    User;
}

// Respuesta de GET /users/me (usuario de la sesión actual)
export interface SessionUserResponse {
  user: User;
}

// Respuesta de los endpoints /users/email-preferences/* (página /baja)
export interface EmailPreferencesResponse {
  message?:     string;
  emailOptOut?: boolean;
}

export interface User {
  _id:          string;
  name:         string;
  email:        string;
  role:         string;
  isVerified:   boolean;
  emailOptOut?: boolean;
  welcomeEmailSentAt?: string | null;
  createdAt:    Date;
  __v:          number;
  profileImage: string;
}
