# AWS deployment approval packet

## Recommended configuration

Use one Linux On-Demand `t3.small` in the existing new-experience AWS project in Mumbai (`ap-south-1`). It has 2 x86 vCPUs and 2 GiB RAM. Choose an AWS console-listed Free Tier eligible standard Ubuntu 24.04 LTS x86 AMI with no marketplace license. Use Standard CPU credits. This caps sustained CPU once credits run low, so measure the actual packaged workload before accepting the node size. Build images off-host and transfer the approved images or source over the restricted operator connection. Reserve 40 GiB of encrypted gp3 at baseline IOPS and throughput for the OS, images, named Compose volumes, logs and backup headroom. The planned ball-history estimate is roughly 3.3 GB before WAL and backups. [AWS EC2 eligibility](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html) · [Burstable baseline](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-credits-baseline-concepts.html)

- Use one existing public subnet and internet gateway, a tagged security group, and one public IPv4. Prefer a single Elastic IP for DNS stability if the project permits it. Otherwise retain the instance's public address during continuous operation and update DNS after any stop/start. Use IMDSv2 and a dedicated operator SSH key. Limit inbound SSH to the operator's current IP. Open TCP 80 and 443 for public traffic. PostgreSQL, Redis, the two API ports and the Nginx debug port stay private or bound to loopback. [AWS VPC pricing](https://aws.amazon.com/vpc/pricing/) · [EC2 addressing](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-instance-addressing.html)
- Point an existing authorized hostname or approved free DNS name to the instance. The Compose public profile runs Caddy for ACME TLS and Nginx for the frontend and WS load balancing. Set `PUBLIC_DOMAIN` to that hostname and `PUBLIC_ORIGIN` to its HTTPS origin. Validate DNS, certificate issuance, HTTPS and WSS before publishing the URL. Budget assumes no DNS or domain purchase. [Compose](../infra/compose.app.yml) · [Caddy configuration](../infra/Caddyfile)
- Keep PostgreSQL, Redis, two API/WebSocket processes and the simulator/BullMQ worker on the same Compose network. Run migrations before either API or the worker, preserve named volumes and restart policies, and cap container logs. This has process-level redundancy on one host. The host and the EBS disk remain shared failure points. [Compose](../docker-compose.yml) · [Architecture](../ARCHITECTURE.md)
- Keep a daily PostgreSQL logical dump, copy it to an authorized off-host location over the operator channel, and rehearse restore. Reserve a small allowance for same-region incremental EBS snapshots if the project permits them. Store runtime secrets in a mode-0600 file on the approved host. Transfer a release artifact from the private repository without giving the host a persistent GitHub credential. Keep AI disabled for the initial infrastructure smoke. Store Sarvam credentials on the approved host once its adapter, quota, and verification plan are ready.

## Project-specific preflight

AWS lists EC2, EBS and VPC for the Free Tier of the new AWS experience. Mumbai is a supported selected Region. The public EC2 eligibility list includes `t3.small` and `gp3`. These published facts do not prove permissions for a particular project, AMI, public address, or snapshot. The owner reports Free Plan, USD 100 credits and 183 days remaining. Confirm those values in AWS Settings or through a read-only authenticated check. Confirm the assigned Region, `DescribeInstanceTypes` with `free-tier-eligible=true`, the exact eligible public AMI, an existing public subnet, available regional instance quota, and project permissions for the security group, one address and snapshots. If a permitted resource or configuration requires a plan change, stop that part of the proposal. [New AWS experience service availability](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html) · [Project Regions](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html) · [Project policies](https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html)

## Estimated AWS credit usage

Conservative December 25 through January 31 window, 38 days and 912 hours. Public price sheet, Linux/shared/on-demand, USD. Ignore time-limited instance freebies and public IPv4 allowances when calculating the base. Storage and snapshot rows reserve two full months. Traffic allowance is aggregate across the project/account as AWS specifies; unrelated usage reduces the available headroom.

| Component | Assumption | Credit estimate |
| --- | --- | ---: |
| EC2 compute | 912 hours × $0.0224 | $20.43 |
| gp3 root/data storage | 40 GiB × $0.0912/GiB-month × 2 | $7.30 |
| Public IPv4 | 912 hours × $0.005 | $4.56 |
| Backup snapshots | 10 GB average stored snapshot blocks × $0.05/GB-month × 2 | $1.00 |
| Baseline internet egress | Up to 100 GB each month within AWS's aggregate allowance | $0.00 |
| **Baseline total** | | **$33.28** |
| Stress allowance | One month with 150 GB total egress, 50 GB billable × $0.1093 | **+$5.47** |
| **Stress-case total** | | **$38.75** |

At 2 KB per delivery frame, 50 viewers connected continuously generate about 89 GB of January score-frame traffic before HTTPS overhead, other events, frontend assets and replay. Track actual network bytes and long history traffic. Budget USD 50 for the plan, including about USD 11.25 beyond the stress estimate and leaving USD 50 of the reported credits unallocated. The hard approval ceiling remains below USD 70. Add a cost and traffic check after the first day, then monitor remaining credits and utilization through January 31. The Free Plan can end on credit exhaustion, so unrelated credit usage and sustained traffic matter. No cost from SARVAM usage is included in this AWS estimate. [Mumbai EC2 and EBS price sheet](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-south-1/index.csv) · [Mumbai data transfer price sheet](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/ap-south-1/index.csv) · [EC2 data transfer pricing](https://aws.amazon.com/ec2/pricing/on-demand/) · [AWS Free account plan](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)

## Release gate

1. Finish browser sign-in and verify temporary project credentials without displaying account IDs, session details or secrets. Configure the official Toolkit for Codex under the named `krikbuzz-live` profile. The Toolkit service uses `us-east-1`; deployment stays in Mumbai.
2. Finish the read-only project preflight and obtain the owner's express approval for the resources and estimate. Confirm the public hostname and SSH source address as needed.
3. Configure the approved host, deploy the measured Compose artifacts and rehearse a restart and restore. Verify dependency status, current simulator cadence, TLS, page load in a fresh browser, and all required HTTP and WSS contracts.
4. Verify two instances over the public connection and run 50 simultaneous WebSocket clients. Record p50/p95/p99/max latency, delivery counts, sequence and duplicate errors and reconnect evidence. Finish real provider moderation, commentary and Ask, innings highlights, real push and voice checks before submission.
