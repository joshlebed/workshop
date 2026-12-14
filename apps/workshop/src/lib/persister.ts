import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Persister } from "@tanstack/react-query-persist-client";

export function createPersister(key: string, active = () => true): Persister {
  return createAsyncStoragePersister({
    storage: {
      getItem: (k) => AsyncStorage.getItem(k),
      removeItem: (k) => AsyncStorage.removeItem(k),
      setItem: async (k, value) => {
        if (active()) await AsyncStorage.setItem(k, value);
      },
    },
    key,
  });
}
