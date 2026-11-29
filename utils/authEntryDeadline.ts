export function authEntryDeadline<T>(task: PromiseLike<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    Promise.resolve(task).then(value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); });
  });
}
