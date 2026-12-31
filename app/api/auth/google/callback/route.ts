import { NextResponse } from "next/server";
import {
  getDemoSessionTokenFromCookie,
  serializeAuthSessionCookie,
  serializeClearDemoSessionCookie,
  shouldUseSecureCookie,
} from "@/lib/auth/cookies";
import { loginOrSignupWithGoogle } from "@/lib/auth/service";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const cookieHeader = request.headers.get("cookie") ?? "";
  const stateMatch = cookieHeader.match(/(?:^|;\s*)google_oauth_state=([^;]+)/);
  const savedState = stateMatch ? decodeURIComponent(stateMatch[1]) : null;

  if (!code || !state || !savedState || state !== savedState) {
    console.error("Google OAuth state mismatch", { hasCode: !!code, state, savedState });
    return NextResponse.redirect(`${origin}/?authError=google_state_invalid`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error("Google OAuth env vars missing");
    return NextResponse.redirect(`${origin}/?authError=google_not_configured`);
  }

  const redirectUri = `${origin}/api/auth/google/callback`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    console.error("Google token exchange failed:", await tokenRes.text());
    return NextResponse.redirect(`${origin}/?authError=google_token_failed`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return NextResponse.redirect(`${origin}/?authError=google_token_missing`);
  }

  const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userRes.ok) {
    console.error("Google userinfo failed:", await userRes.text());
    return NextResponse.redirect(`${origin}/?authError=google_userinfo_failed`);
  }

  const googleUser = (await userRes.json()) as {
    email?: string;
    name?: string;
  };

  if (!googleUser.email) {
    return NextResponse.redirect(`${origin}/?authError=google_email_missing`);
  }

  try {
    const demoToken = getDemoSessionTokenFromCookie(request);
    const result = await loginOrSignupWithGoogle({
      email: googleUser.email,
      fullName: googleUser.name,
      demoToken,
    });

    const secure = shouldUseSecureCookie(request);
    const response = NextResponse.redirect(`${origin}/`);

    response.headers.append(
      "Set-Cookie",
      serializeAuthSessionCookie(result.token, result.expiresAt, secure),
    );
    if (demoToken) {
      response.headers.append(
        "Set-Cookie",
        serializeClearDemoSessionCookie(secure),
      );
    }
    response.headers.append(
      "Set-Cookie",
      `google_oauth_state=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
    );

    return response;
  } catch (error) {
    console.error("loginOrSignupWithGoogle error:", error);
    return NextResponse.redirect(`${origin}/?authError=google_db_error`);
  }
}