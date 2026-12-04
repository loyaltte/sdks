# Security policy

Please **do not** report security problems in public.

Report a vulnerability privately through GitHub: open the **Security** tab of this repository and choose
**Report a vulnerability**. Only the Loyaltte team can see the report. We aim to reply within 3 working days and
will keep you updated until it is fixed.

Include what you found, how to reproduce it, and which SDK and version it affects.

## Supported versions

Security fixes go into the latest release of each SDK. See the changelog in the developer portal for versions.

## Keys

The publishable key (`lak_…`) is designed to be public: it sits inside apps and web pages and can only send
events, register a device and read the signed-in customer's own card and inbox. A secret key (`lyt_…`) or
identify secret (`lps_…`) found in public is a real problem: report it the same way.
