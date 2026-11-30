# GTC Go 请求目录

这份目录基于 2026-11-30 在登录后的 GTC Go 页面进行的浏览器观察。账户权限、地区和版本会影响可见页面。表格按 HTTP 方法和路径去重。字段类型来自当时的请求结构，示例仅保留结构。

| 方法与路径 | 观察页面 | 请求字段 | 响应 |
| --- | --- | --- | --- |
| POST `/api/ib_security/access_state` | dashboard、首页、入金、设置、交易报表 | 空请求或未捕获请求体 | 200、429，JSON 包含 code、message、data |
| POST `/api/member/info` | 首页、入金、出金、转账、档案资料 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/exchange/opt_my_account` | 首页、账户管理、转账、真实交易 | `type` string、`sort_type` string | 200、429，JSON 包含 code、message、data |
| POST `/api/member/country_business_permission` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/member/safety_guarantee_tip_info` | 首页、交易 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/offline_activity/banners` | 首页、交易、账户管理 | `device` string、`after_id` number、`list_rows` number | 200，JSON 包含 code、message、data |
| POST `/api/report/my_funds_report` | 首页、资金明细 | `start_time_dt` string、`end_time_dt` string | 200，JSON 包含 code、message、data |
| POST `/api/campaign/banner_list` | 首页 | `location` string | 200，JSON 包含 code、message、data |
| POST `/api/pub/get_account_type` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/exchange/ext_my_account` | 首页、账户管理、转账 | `type` string、`sort_type` string | 200，JSON 包含 code、message、data |
| POST `/api/exchange/get_default_account` | 首页、账户管理、转账、真实交易 | 空请求或未捕获请求体 | 200、429，JSON 包含 code、message、data |
| POST `/api/pub/get_leverage` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/exchange/get_ext_server_list` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/symbol/svg_list` | 首页、交易、账户管理、转账 | `image_type` string | 200，JSON 包含 code、message、data |
| POST `/api/pub/rsa_key` | 首页、账户管理、转账 | `scene` string、`client` string | 200，JSON 包含 code、message、data |
| POST `/api/comm/language_list` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/pub/config` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/article/get_unread_num` | 首页、账户管理、转账 | `cate_id` number | 200，JSON 包含 code、message、data |
| POST `/api/article/get_application_list` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/campaign/popupads_list` | 首页 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/trade/check_permission` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/pub/get_country` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/report/my_wallet_report` | 首页、转账、资金明细 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/pub/get_disabled_country` | 首页、账户管理、转账 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/report/my_mt_analysis_report` | 交易、账户管理 | `loginid` string、`server_id` string | 200，JSON 包含 code、message、data |
| POST `/api/member/get_invite_url_new` | 交易、账户管理 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/security/get_risk_group_permission_config` | 入金、出金、转账、交易、智能跟单 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/pay/get_pay` | 入金 | `opt_type` string | 200，JSON 包含 code、message、data |
| POST `/api/pay/get_currency` | 入金 | `opt_type` string | 200，JSON 包含 code、message、data |
| POST `/api/pay/pay_out_channle` | 出金 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/cash/get_my_wallet_list` | 出金、转账 | `scene` number | 200，JSON 包含 code、message、data |
| POST `/api/security/get_limitation_time_info` | 出金 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/v2/pay/money_change_detail_search_signal` | 资金明细 | `server_id` string、`loginid` string、`from` number、`page_size` number、`start_time` number、`end_time` number、`start_time_dt` string、`end_time_dt` string | 200，JSON 包含 code、message、data |
| POST `/api/pay/money_change_search_config` | 资金明细 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/pub/mt_server_list` | 交易报表 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/report/my_mt_trade_fund_report` | 交易报表 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/report/my_mt_trade_statics_report` | 交易报表 | `start_time_dt` string、`end_time_dt` string、`page` number、`page_size` number | 200，JSON 包含 code、message、data |
| POST `/api/kyc/kyc_type` | 档案资料 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/kyc/myinfo` | 档案资料 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/work_order/account` | 工单中心 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/work_order/config` | 工单中心 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/work_order/index` | 工单中心 | `page` number、`page_size` number、`status` string、`keyword` string、`account` null、`type` null | 200，JSON 包含 code、message、data |
| POST `/api/article/index` | 通知 | `cate_id` string、`read_status` string、`page` number、`page_size` number | 200，JSON 包含 code、message、data |
| POST `/api/campaign/list` | 活动 | `type` number、`page` number、`page_size` number | 200，JSON 包含 code、message、data |
| POST `/api/course/live_list` | 课程 | `page` number、`page_size` number、`zhibo_status` string | 200，JSON 包含 code、message、data |
| POST `/api/agent/get_ib_widget_token` | GTC 奖励 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| GET `/api/open/returningai/getWidgetToken` | GTC 奖励 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/member/get_customer_bylevel` | 分享 | `page` number、`page_size` number、`is_true` boolean、`unique_identifier` string、`country` null、`kyc_status` null、`level` number | 200，JSON 包含 code、message、data |
| POST `/api/member/my_commission_total` | 分享 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/trade/symbol` | 交易 | `exchange_name` string、`loginid` string、`keyword` string、`type` string、`page_size` number | 200，JSON 包含 code、message、data |
| POST `/api/trade/get_type_list` | 交易 | `exchange_name` string、`loginid` string | 200，JSON 包含 code、message、data |
| POST `/api/trade/order_position` | 交易 | `exchange_name` string、`loginid` string、`cmd` number、`page` number、`pageSize` number、`page_size` number | 200，JSON 包含 code、message、data |
| POST `/api/trade/symbol_info` | 交易 | `symbol` string、`exchange_name` string、`loginid` string | 200，JSON 包含 code、message、data |
| POST `/api/trade/get_ratio` | 交易、账户管理 | `symbol` string、`server_id` string | 200，JSON 包含 code、message、data |
| POST `/api/trade/mt_safe_code` | 交易 | `exchange_name` string、`loginid` string | 200，JSON 包含 code、message、data |
| POST `/api/kchart/chart` | 交易 | `symbol` string、`exchange_name` string、`loginid` string、`date` number、`count` number | 200，JSON 包含 code、message、data |
| POST `/api/member/close_sum` | 交易 | `server` string、`loginid` string、`start_time` number、`end_time` number | 200，JSON 包含 code、message、data |
| POST `/api/v2/trade/close_list` | 交易 | `server_id` number、`loginid` number、`page` number、`page_size` number、`position_id` string、`start_time` number、`end_time` number、`start_time_dt` string、`end_time_dt` string | 200，JSON 包含 code、message、data |
| POST `/api/v2/security/get_risk_param` | 设置 | `security_code` string | 200，JSON 包含 code、message、data |
| POST `/api/member/bank_list` | 设置 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/risk_withdraw/limit_rules` | 设置 | 空请求或未捕获请求体 | 200，JSON 包含 code、message、data |
| POST `/api/follow1/store` | 智能跟单 | `loading` boolean、`page` number、`page_size` number、`total` number、`sort` string、`keyword` string | 200，JSON 包含 code、message、data |
| POST `/api/pamm/store` | PAMM | `page` number、`page_size` number、`keyword` string、`sort` string | 200，JSON 包含 code、message、data |

## 连接和内部依赖

- 浏览器从 `web.mygtc.app` 加载页面和静态资源，通过 `wss://apiv1.mygtc.app/ws` 订阅交易数据。传输层还观察到 AppsFlyer、Sentry、Cloudflare、Returning.ai 及静态资源 CDN 请求。
- 组件令牌、风控接口和浏览器遥测记录为内部依赖。MCP 以固定业务工具提供可调用的接口。
- 账户列表和钱包报表使用 Bearer Token 在 Windows 和 ECS 的独立 Node.js 进程实测。两份响应都返回 HTTP 200、业务码 200 和数据，调用均省略 Cookie。
- 网页客户端包含会话续期逻辑。当前会话令牌模式由调用方提供有效访问令牌，到期后重新授权。

## 网页提交与回执

| 路径 | 动作 | 证据和用途 |
| --- | --- | --- |
| `POST /api/cash/pay` | 站内转账 | 前端引用。按转出和转入账户、币种及金额匹配用户在网页提交后的回执。 |
| `POST /api/pay/withdraw` | 出金 | 前端引用。按源账户、币种及金额匹配网页提交后的回执。 |
| `POST /api/trade/order_modify` | 部分订单修改 | 前端引用。按账户和订单参数匹配已识别的 HTTP 回执。 |
| `wss://apiv1.mygtc.app/ws` | 开仓、挂单、改单、撤单、平仓 | 前端使用 WebSocket 请求序号关联交易回执。MCP 监听该页用户提交后的回执。 |
| `POST /api/pay/pay` | 入金 | 前端引用。匹配网页上传的账户、USD 金额和支付渠道币种，并记录 GTC 受理结果。后续支付状态以原站或支付机构的回执为准。 |

## 版本和验收

GTC Go 网页接口随站点发布变化。支付和交易写入通过原站确认。真实资金通道的验收记录以券商提供的沙箱、明确的实测结果和资金流水为准。
