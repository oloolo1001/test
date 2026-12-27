export class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
  }
}

export function normalizeUsername(value) {
  if (typeof value !== 'string') {
    throw new ValidationError('Usuario no válido');
  }
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    throw new ValidationError('El usuario debe tener 3-20 caracteres: letras, números o guion bajo');
  }
  return username;
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) {
    throw new ValidationError('La contraseña debe tener entre 10 y 128 caracteres');
  }
  return value;
}

export function usernameToEmail(username) {
  return `${normalizeUsername(username)}@players.terra-tycoon.invalid`;
}

export function asyncHandler(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}
