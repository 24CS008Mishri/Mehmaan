// Passive Fortress recorder. Start one process per isolated floor partition.
#include <ignition/transport/Node.hh>
#include <ignition/msgs/contacts.pb.h>
#include <chrono>
#include <thread>
#include <iostream>
#include <fstream>
#include <algorithm>
#include <mutex>
#include <map>
using namespace std::chrono;
using ignition::transport::Node;
std::mutex lock;
std::map<std::string,unsigned long> pairs;
unsigned long messages=0;
void contacts(const ignition::msgs::Contacts &m) {
  std::lock_guard<std::mutex> guard(lock);
  ++messages;
  for (const auto &p:m.contact()) {
    auto a=p.collision1().name(), b=p.collision2().name();
    if (a>b) std::swap(a,b);
    ++pairs[a+" / "+b];
  }
}
int main(int argc,char**argv){
  if(argc!=2)return 2;
  Node n;
  std::vector<std::string> topics;
  for(int i=0;i<12;i++){
    std::this_thread::sleep_for(milliseconds(250));
    n.TopicList(topics);
    if(std::count_if(topics.begin(),topics.end(),[](auto &t){return t.size()>8 && t.substr(t.size()-8)=="/contact";})>=6)break;
  }
  unsigned sources=0;
  for(auto &t:topics) if(t.find("/model/delivery_robot/")!=std::string::npos && t.size()>8 && t.substr(t.size()-8)=="/contact")sources+=n.Subscribe(t,contacts);
  if(sources<6)return 3;
  std::cout<<"monitored sensors "<<sources<<std::endl;
  while(!std::ifstream(argv[1]).good())std::this_thread::sleep_for(milliseconds(200));
  std::lock_guard<std::mutex> guard(lock);
  std::cout<<"messages "<<messages<<std::endl;
  for(auto &p:pairs)std::cout<<p.second<<" "<<p.first<<std::endl;
  return messages?0:4;
}
