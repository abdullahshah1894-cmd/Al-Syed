// Share pending reads only. Never retain response data or combine write requests.
export const createReadPool = () => {
  const pending = new Map();
  return {
    clear: () => pending.clear(),
    run(key, load) {
      if (pending.has(key)) return pending.get(key);
      const promise = Promise.resolve().then(load).finally(() => {
        if (pending.get(key) === promise) pending.delete(key);
      });
      pending.set(key, promise);
      return promise;
    },
  };
};
