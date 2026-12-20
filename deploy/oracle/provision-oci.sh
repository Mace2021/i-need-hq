#!/usr/bin/env bash
# Run from the repo folder in OCI Cloud Shell:  bash deploy/oracle/provision-oci.sh
# Creates the network + an Always Free VM (first run only), copies this code to it and installs/updates I Need HQ.
# Safe to re-run any time to deploy the latest code: secrets on the server are kept.
set -uo pipefail
C="${OCI_TENANCY:?}"; R="${OCI_REGION:-us-phoenix-1}"
say(){ printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
mkdir -p ~/.ssh && chmod 700 ~/.ssh; [ -f ~/.ssh/ihq ] || ssh-keygen -q -t rsa -b 4096 -N '' -C ihq-cloudshell -f ~/.ssh/ihq
IID=$(oci compute instance list -c "$C" --display-name i-need-hq --lifecycle-state RUNNING --query 'data[0].id' --raw-output 2>/dev/null)
if [ -z "$IID" ] || [ "$IID" = "null" ]; then
  say "Network"
  VCN=$(oci network vcn list -c "$C" --display-name ihq-vcn --query 'data[0].id' --raw-output 2>/dev/null)
  if [ -z "$VCN" ] || [ "$VCN" = "null" ]; then
    VCN=$(oci network vcn create -c "$C" --cidr-block 10.0.0.0/16 --display-name ihq-vcn --dns-label ihqvcn --wait-for-state AVAILABLE --query data.id --raw-output)
    IGW=$(oci network internet-gateway create -c "$C" --vcn-id "$VCN" --is-enabled true --display-name ihq-igw --wait-for-state AVAILABLE --query data.id --raw-output)
    RT=$(oci network vcn get --vcn-id "$VCN" --query 'data."default-route-table-id"' --raw-output)
    oci network route-table update --rt-id "$RT" --force --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" >/dev/null
    SL=$(oci network vcn get --vcn-id "$VCN" --query 'data."default-security-list-id"' --raw-output)
    rule(){ echo "{\"protocol\":\"6\",\"source\":\"0.0.0.0/0\",\"tcpOptions\":{\"destinationPortRange\":{\"min\":$1,\"max\":$1}}}"; }
    oci network security-list update --security-list-id "$SL" --force --ingress-security-rules "[$(rule 22),$(rule 80),$(rule 443)]" --egress-security-rules '[{"protocol":"all","destination":"0.0.0.0/0"}]' >/dev/null
    oci network subnet create -c "$C" --vcn-id "$VCN" --cidr-block 10.0.0.0/24 --display-name ihq-public --dns-label pub --wait-for-state AVAILABLE >/dev/null
  fi
  SUB=$(oci network subnet list -c "$C" --vcn-id "$VCN" --display-name ihq-public --query 'data[0].id' --raw-output)
  say "Server (Always Free)"
  for SHAPE in VM.Standard.A1.Flex VM.Standard.E2.1.Micro; do
    IMG=$(oci compute image list -c "$C" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" --shape "$SHAPE" --sort-by TIMECREATED --sort-order DESC --query 'data[0].id' --raw-output)
    for AD in $(oci iam availability-domain list -c "$C" --query 'data[].name' --raw-output | tr -d '[]",'); do
      echo "Trying $SHAPE in $AD ..."
      CFG=""; [ "$SHAPE" = VM.Standard.A1.Flex ] && CFG='--shape-config {"ocpus":1,"memoryInGBs":6}'
      IID=$(oci compute instance launch -c "$C" --availability-domain "$AD" --shape "$SHAPE" $CFG --image-id "$IMG" --subnet-id "$SUB" \
        --assign-public-ip true --display-name i-need-hq --boot-volume-size-in-gbs 50 --ssh-authorized-keys-file ~/.ssh/ihq.pub \
        --wait-for-state RUNNING --query data.id --raw-output 2>/tmp/launch.err) && [ -n "$IID" ] && break 2
      grep -o '"message": "[^"]*"' /tmp/launch.err | head -1
    done
  done
  [ -n "$IID" ] && [ "$IID" != "null" ] || { echo "Oracle has no free capacity right now. Re-run this later: bash ihq-oci.sh"; exit 1; }
fi
IP=$(oci compute instance list-vnics --instance-id "$IID" --query 'data[0]."public-ip"' --raw-output)
echo "Server public IP: $IP"
say "Waiting for SSH"
for i in $(seq 1 40); do ssh -i ~/.ssh/ihq -o StrictHostKeyChecking=accept-new -o ConnectTimeout=5 ubuntu@"$IP" true 2>/dev/null && break; sleep 6; done
say "Copying the app to the server"
cd "$(dirname "$0")/../.."
tar --exclude=.git --exclude=node_modules --exclude=data -czf - . | ssh -i ~/.ssh/ihq ubuntu@"$IP" "rm -rf /tmp/ihq-src && mkdir -p /tmp/ihq-src && tar xzf - -C /tmp/ihq-src"
say "Installing I Need HQ"
ssh -i ~/.ssh/ihq ubuntu@"$IP" "sudo IHQ_SRC=/tmp/ihq-src IHQ_SHA=$(git rev-parse HEAD 2>/dev/null) bash /tmp/ihq-src/deploy/oracle/setup.sh ineedhq.com"
echo "IHQ_IP=$IP"
