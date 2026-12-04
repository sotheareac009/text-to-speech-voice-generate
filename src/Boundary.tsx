/**
 * The last thing between a render fault and a white window.
 *
 * React unmounts the whole tree when a render throws, and with nothing to
 * catch it the window goes blank — no message, no clue, and no sign that
 * anything survived. That is a bad failure here in particular, because the
 * voiced scenes live in the browser's own storage and an hour of rendering
 * looks lost when the screen goes white. It isn't: the audio is on disk and
 * the list of it is in storage, and the fault is almost always one field of
 * one scene that the UI tried to format.
 *
 * So this says what broke and offers a reload, which is all that is needed
 * when the thrown field came from a scene saved by an older build. It also
 * offers to forget the saved scene list, as the way out of the case where the
 * reload hits the same fault immediately — that discards the list, not the
 * takes, which stay in the library.
 */

import { Component, type ErrorInfo, type ReactNode } from "react";

const VOICED_KEY = "voice-studio-voiced-scenes";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class Boundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Kept in the console, where the stack is readable and copyable.
    console.error("Voice Studio stopped drawing:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="boundary">
        <h1>Voice Studio stopped drawing</h1>
        <p className="boundary-note">
          Nothing has been lost — your takes are on disk and the scenes you have
          voiced are still listed. This is the window, not the work.
        </p>
        <pre className="boundary-error">{error.message}</pre>
        <div className="boundary-actions">
          <button className="btn primary" onClick={() => location.reload()}>
            Reload the window
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              localStorage.removeItem(VOICED_KEY);
              location.reload();
            }}
            title="Discards the list of which scenes have been voiced. The takes themselves stay in the library."
          >
            Forget the voiced scene list and reload
          </button>
        </div>
      </div>
    );
  }
}
