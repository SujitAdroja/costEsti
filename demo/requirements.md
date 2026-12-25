# ShopNest: Functional Requirements Document (FRD)

Version 1.2 · Owner: Product team · Status: Approved for build

## 1. Purpose

ShopNest is an online marketplace where small sellers in India list products, upload photos and take payments. This document describes what the first year of the product must do, so the engineering team can plan hosting and cost.

## 2. Users and growth

2.1 We expect about 1,000 monthly active users at launch, mostly invited sellers and their first customers.

2.2 Marketing plans a city-by-city rollout. We expect 10,000 monthly active users by month 6 and 50,000 monthly active users by month 12.

2.3 Busy periods are festival sales (Diwali, Republic Day). Traffic on sale days can be several times a normal day.

## 3. Features

3.1 Sellers upload up to 10 product photos each. Buyers browse and search the catalogue.

3.2 Live order updates are pushed to the seller dashboard as they happen.

3.3 Payments are taken by card and UPI through a payment gateway.

3.4 Planned for month 6: full-text product search with filters and typo tolerance.

3.5 Planned for month 9: monthly sales reports for sellers, generated as PDF and emailed.

3.6 Later (not committed): short product videos. This is optional and should not drive the hosting choice.

## 4. Data and compliance

4.1 Customer and payment-related data is personal data under Indian law.

4.2 All customer data must be stored in India. No customer data may be stored or processed outside India.

4.3 Product photos may be served through a CDN, but the original files must stay in India.

## 5. Availability and backup

5.1 The marketplace should be available 99.9% of the time. Sellers lose sales when it is down.

5.2 Daily backups are required, kept for at least 30 days, and a restore must be tested every quarter.

## 6. Company policy

6.1 The company already has an approved vendor list. PostgreSQL is the approved database.

6.2 Containers that scale to zero would be nice to have, to save money at night, but they are not required.

6.3 Vendor support with a business-hours response is preferred.
