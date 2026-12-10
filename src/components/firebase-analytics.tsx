"use client";

import { useEffect } from "react";
import { firebaseApp } from "@/lib/firebase-client";
import { firebaseConfig } from "@/lib/firebase-config";

export function FirebaseAnalytics() {
  useEffect(() => {
    if (!firebaseConfig.measurementId) return;

    async function startAnalytics() {
      const { getAnalytics, isSupported } = await import("firebase/analytics");
      if (await isSupported()) getAnalytics(firebaseApp());
    }

    void startAnalytics().catch((error) => {
      console.warn("Firebase Analytics could not start", error);
    });
  }, []);

  return null;
}
