ALTER TABLE public.properties
  ADD COLUMN admin_price_override integer CHECK (admin_price_override > 0);

COMMENT ON COLUMN public.properties.admin_price_override IS
  'Sale price selected by an administrator. NULL follows the provider price.';

CREATE FUNCTION public.preserve_admin_property_price()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.price_amount := coalesce(NEW.admin_price_override, NEW.price_amount);
  RETURN NEW;
END;
$$;

CREATE TRIGGER preserve_admin_property_price
  BEFORE UPDATE OF price_amount, admin_price_override ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.preserve_admin_property_price();
