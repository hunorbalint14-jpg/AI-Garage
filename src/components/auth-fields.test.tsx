// @vitest-environment jsdom
import { useState } from "react";
import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { AuthField } from "./auth-fields";

function Form() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <>
      <AuthField id="email" label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <AuthField
        id="password"
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <output>{`${email}|${password}`}</output>
    </>
  );
}

it("keeps text entered before React starts", async () => {
  const box = document.createElement("div");
  document.body.append(box);
  box.innerHTML = renderToString(<Form />);
  box.querySelector<HTMLInputElement>("#email")!.value = "a@b.co";
  box.querySelector<HTMLInputElement>("#password")!.value = "secret";

  await act(async () => void hydrateRoot(box, <Form />));

  expect(box.querySelector("output")!.textContent).toBe("a@b.co|secret");
  expect(box.querySelector<HTMLInputElement>("#email")!.value).toBe("a@b.co");
});
