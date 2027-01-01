import { create } from "zustand";

type SourceNotice = {
  id: string;
  name: string;
  message: string;
  retry: () => void;
  dismiss: () => void;
};

// The compositor owns the media, even while the Sources dock is closed.
export const useSourceNotices = create<{ notices: SourceNotice[]; preparation?: string }>(() => ({ notices: [] }));
