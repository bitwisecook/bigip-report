# Set up a live BIG-IP report

The [report generator](https://bitwisecook.github.io/bigip-report/bigip-report-generator/)
reads selected BIG-IP objects through iControl REST and generates the report
in your browser. The reads give a snapshot from a sequence of requests. You
can also open a UCS or SCF file in the generator.

## Connect to a BIG-IP

1. Connect your workstation to the management network or VPN. Use a private HTTPS
   address. The browser must trust the TLS certificate for that address.
2. Open the generator. Select **Use a live BIG-IP**.
3. Enter the HTTPS origin, with a port if necessary. Enter only the address,
   such as `https://bigip-report.example.net:8443`. Use the address that your
   administrator gives you.
4. Enter an iControl REST token or the username and password of a local account
   that supports HTTP Basic authentication. Use an account with permission to
   read the required objects.
5. Select **Read configuration**. If the browser requests local network
   access, grant it for this connection. After the snapshot is ready, select
   **Generate report**.

In direct mode, the browser sends credentials and requests only to the selected
BIG-IP. If your organisation provides a private gateway, the browser connects to
that gateway and the gateway forwards authenticated reads to its configured
BIG-IP. Report generation stays in the browser in both modes.

## Use the local Python proxy

Use this option if your browser can reach the lab or VPN but BIG-IP blocks the
Pages preflight. It needs Python 3.9 or later and uses the Python standard
library. [Download the helper](https://raw.githubusercontent.com/bitwisecook/bigip-report/main/scripts/live_report_proxy.py)
and run it from your workstation:

```sh
python3 live_report_proxy.py --upstream https://bigip.example.net
```

If BIG-IP uses a private certificate authority, append `--ca ./lab-ca.pem`.
Use the hostname on the BIG-IP certificate. Leave the command running, open the
hosted generator, and enter `http://127.0.0.1:8765` in **Use a live BIG-IP**.
Allow the browser to access apps on your device if it asks, then enter your
normal BIG-IP credentials and generate the report. Press Ctrl-C to stop the
proxy when you finish.

The proxy listens on the workstation only. It accepts the generator's read
requests, forwards them over verified HTTPS to one BIG-IP, and leaves
authentication to that device. It keeps no credential or configuration logs.
For a generator hosted on a different HTTPS origin, add
`--origin https://reports.example.net`.

## Configure browser access

The hosted generator uses the origin `https://bitwisecook.github.io`. The
origin includes the scheme and host. It does not include the repository path.
The browser sends an unauthenticated `OPTIONS` request before it sends an
authenticated cross-origin `GET`. A successful `curl` GET alone does not
test browser access. [F5 iControl REST guide to CORS](https://cdn.f5.com/websites/devcentral.f5.com/downloads/icontrol-rest-api-user-guide-16-1-0.pdf#page=21)

For a BIG-IP release with a supported management API CORS policy, add the exact
origin and allow the headers below. If the management endpoint returns
`401` to the preflight, use a private HTTPS gateway that you control, on the
existing management network. Give each device its own gateway address.

On the gateway:

1. Configure a fixed upstream BIG-IP and verify its TLS certificate and name.
   Limit client access to the lab or management VPN. Keep any existing BIG-IP
   management access restrictions in place.
2. Permit only `GET` and `OPTIONS` on the report's read paths. Start with
   `/mgmt/tm/sys/version` and the collections under `/mgmt/tm/` in the
   table below. Preserve collection query parameters so that paging and
   expanded pool members work.
3. For an `OPTIONS` preflight from the exact allowed origin, with requested
   method `GET` and one of the listed authentication headers, return
   `204` at the gateway. This response has no configuration data. Forward
   each GET with the supplied authentication header and leave BIG-IP
   authentication in place.
4. Return the exact `Access-Control-Allow-Origin` on GET responses to the
   allowed origin, including errors. Add `Vary: Origin` if the response
   depends on the request origin. Keep credentials and configuration bodies
   out of access logs and caches.

| Response header | Value |
| --- | --- |
| `Access-Control-Allow-Origin` | `https://bitwisecook.github.io` |
| `Access-Control-Allow-Methods` | `GET` |
| `Access-Control-Allow-Headers` | `Authorization, X-F5-Auth-Token` |

| Read | Path relative to `/mgmt/tm/` |
| --- | --- |
| Software version | `sys/version` |
| Virtual servers, pools and members, nodes, iRules | `ltm/virtual`, `ltm/pool`, `ltm/node`, `ltm/rule` |
| Client and server TLS profiles | `ltm/profile/client-ssl`, `ltm/profile/server-ssl` |
| Certificate metadata | `sys/file/ssl-cert` |

An origin authorises every page on that origin. If your organisation needs to
approve only the report application, host the reviewed generator at a dedicated
private HTTPS origin and allow that origin. [MDN same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)

## Verify the endpoint

Run this from the same workstation that will open the report. Change the
address to your approved BIG-IP or gateway address. Use
`x-f5-auth-token` in the last header if you will use a token.

```sh
curl -i --request OPTIONS \
  --header 'Origin: https://bitwisecook.github.io' \
  --header 'Access-Control-Request-Method: GET' \
  --header 'Access-Control-Request-Headers: authorization' \
  https://bigip-report.example.net:8443/mgmt/tm/sys/version
```

Look for a 2xx response and the three CORS headers above. For comparison, a
local account that supports Basic authentication can make the GET below.
curl prompts for the password. If this succeeds and the preflight fails, the
management API is reachable and the browser policy still needs to be configured.

```sh
curl --fail-with-body --user reader \
  https://bigip-report.example.net:8443/mgmt/tm/sys/version
```

Check that a
preflight from a different origin is refused and that unauthenticated GET
still requires authentication. Then use **Read configuration** in the browser
and generate the report. That last check also verifies browser TLS trust,
local network permissions and access to the other collections.

If the endpoint cannot permit browser access, open an SCF or UCS file in the
generator. A downloaded copy of the generator is suitable for that offline
workflow. Browsers apply origin rules to local HTML as well.
[MDN guidance on local files and CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS/Errors/CORSRequestNotHttp)
