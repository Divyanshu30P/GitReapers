declare namespace chrome {
  namespace action {
    const onClicked: {
      addListener(callback: (tab: { id?: number; url?: string }) => void): void;
    };
  }
  namespace scripting {
    function executeScript(injection: { target: { tabId: number; allFrames?: boolean }; files: string[] }): Promise<unknown[]>;
  }
  namespace runtime {
    const id: string;
    function getURL(path: string): string;
    const onMessage: {
      addListener(
        callback: (
          message: Record<string, unknown>,
          sender: { id?: string; tab?: { id?: number } },
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
      removeListener(
        callback: (
          message: Record<string, unknown>,
          sender: { id?: string; tab?: { id?: number } },
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }
  namespace tabs {
    function create(opts: { url: string }): Promise<{ id?: number }>;
    function query(queryInfo: { url?: string | string[] }): Promise<Array<{ id?: number; url?: string }>>;
    function sendMessage(tabId: number, message: unknown): Promise<unknown>;
  }
}
