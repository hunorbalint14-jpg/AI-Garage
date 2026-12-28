/** A phone number that calls when tapped. */
export function PhoneLink({
  phone,
  className = "underline",
  children = phone,
  ...rest
}: { phone: string } & React.ComponentProps<"a">) {
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={className} {...rest}>
      {children}
    </a>
  );
}
