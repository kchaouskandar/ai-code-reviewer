import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Home from "./pages/Home";
import Login from "./pages/Login";
import ReviewPage from "./pages/ReviewPage";
import Reviews from "./pages/Reviews";
import TryIt from "./pages/TryIt";

const TOKEN_KEY = "dashboard-token";

function useRoute() {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => window.location.hash.replace(/^#/, "") || "/",
  );
}

export default function App() {
  const route = useRoute();
  // sessionStorage: the token is forgotten when the tab closes.
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? "");

  const signIn = useCallback((value: string) => {
    sessionStorage.setItem(TOKEN_KEY, value);
    setToken(value);
  }, []);
  const signOut = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);

  const reviewId = /^\/reviews\/(\d+)$/.exec(route)?.[1];
  const isPrivate = route === "/reviews" || route === "/try" || reviewId;

  let page;
  if (isPrivate && !token) page = <Login onSignIn={signIn} />;
  else if (route === "/reviews") page = <Reviews token={token} onUnauthorized={signOut} />;
  else if (reviewId) page = <ReviewPage key={reviewId} id={reviewId} token={token} onUnauthorized={signOut} />;
  else if (route === "/try") page = <TryIt token={token} onUnauthorized={signOut} />;
  else if (route === "/") page = <Home />;
  else page = <><h1>Page not found</h1><a href="#/">Go to the home page</a></>;

  return (
    <>
      <header>
        <a className="brand" href="#/">AI Code Reviewer</a>
        <nav aria-label="Main">
          <a href="#/reviews" aria-current={route.startsWith("/reviews") ? "page" : undefined}>Reviews</a>
          <a href="#/try" aria-current={route === "/try" ? "page" : undefined}>Try it</a>
          {token && <button className="link" onClick={signOut}>Sign out</button>}
        </nav>
      </header>
      <main>{page}</main>
    </>
  );
}
