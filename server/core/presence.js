// Presencia: transformaciones puras (usuarios conectados y cursores).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const emptyPresence = () => ({ users: {} });

export const joinUser = (p, user, at) => ({
  users: { ...p.users, [user.id]: { id: user.id, name: user.name, joinedAt: at, cursor: null } },
});

export const leaveUser = (p, userId) => {
  const { [userId]: _gone, ...rest } = p.users;
  return { users: rest };
};

// Devuelve el mismo objeto p si el movimiento se ignora (usuario desconocido o coordenadas inválidas).
export const moveCursor = (p, userId, x, y) =>
  Object.hasOwn(p.users, userId) && isNum(x) && isNum(y)
    ? { users: { ...p.users, [userId]: { ...p.users[userId], cursor: { x, y } } } }
    : p;

export const listUsers = (p) => Object.values(p.users).map(({ id, name, joinedAt }) => ({ id, name, joinedAt }));
